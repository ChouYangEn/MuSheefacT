"""Image(s) -> MST text: whole / strips modes (findStrips ported from reader.js), sanitize, validate + 1 retry."""
from __future__ import annotations

import io
import re
from typing import Any, Callable

from PIL import Image

from .. import config
from ..grammar import HEADER_KEYS
from ..parser import _is_chordlyric_with_bars
from ..validate import summarize, validate
from . import prompts, registry
from .provider import Completion, Provider, ProviderError, ProviderUnavailable

Progress = Callable[[str, float], None]
_DEDUPE_KEYS = sorted(HEADER_KEYS - {"chord", "strum", "arp"}, key=len, reverse=True)
_HEADER_LINE = re.compile(r"^(" + "|".join(re.escape(k) for k in _DEDUPE_KEYS) + r")\s*:.*$", re.M | re.I)
_NAMED = re.compile(r"^(tab|rh|lh|bass|v[2-9]|drum|uke|strum|arp)\s*:\s?", re.I)


# ---------------------------------------------------------------- images

def load_image(data: bytes, max_side: int | None = None) -> Image.Image:
    """Decode, flatten transparency on white, downscale so the longest side <= max_side."""
    img = Image.open(io.BytesIO(data))
    img.load()
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[-1])
        img = bg
    else:
        img = img.convert("RGB")
    max_side = max_side or int(config.get()["ai"]["ocr"].get("max_side", 1800))
    scale = min(1.0, max_side / max(img.size))
    if scale < 1:
        img = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)
    return img


def validate_images(images: list[bytes], names: list[str] | None = None) -> None:
    """Raise ValueError naming the first input that Pillow cannot decode (before any provider call)."""
    for i, data in enumerate(images):
        try:
            with Image.open(io.BytesIO(data)) as img:
                img.verify()
        except Exception as exc:  # UnidentifiedImageError, truncated files, ...
            label = (names[i] if names and i < len(names) and names[i] else f"第 {i + 1} 張")
            raise ValueError(f"{label} 不是可讀取的圖片：{exc}") from exc


def to_png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def ink_profile(img: Image.Image) -> list[int]:
    """Per-row count of dark pixels (luminance < 150), sampling every 2nd column like reader.js."""
    w, h = img.size
    gray = img.convert("L").resize((max(1, (w + 1) // 2), h), Image.NEAREST)
    ink = gray.point(lambda v: 1 if v < 150 else 0)
    raw = ink.tobytes()
    sw = gray.width
    return [raw[y * sw:(y + 1) * sw].count(1) for y in range(h)]


def find_strips(img: Image.Image, min_gap_ratio: float | None = None) -> list[tuple[int, int]]:
    """Horizontal systems by ink projection (port of reader.js findStrips)."""
    w, h = img.size
    ratio = min_gap_ratio if min_gap_ratio is not None else float(config.get()["ai"]["ocr"].get("strip_min_gap_ratio", 0.012))
    ink = ink_profile(img)
    thr = max(2, w * 0.002)
    gap_min = max(14, round(h * ratio))
    segs: list[list[int]] = []
    y = 0
    while y < h:
        while y < h and ink[y] <= thr:
            y += 1
        if y >= h:
            break
        start, blank, end = y, 0, y
        while y < h:
            if ink[y] > thr:
                blank, end = 0, y
            else:
                blank += 1
                if blank >= gap_min:
                    break
            y += 1
        segs.append([start, end])
    merged: list[list[int]] = []
    for s in segs:
        hgt = s[1] - s[0]
        if merged and (hgt < 40 or ((s[0] - merged[-1][1]) < gap_min * 1.6 and hgt < 70)):
            merged[-1][1] = s[1]
        else:
            merged.append(list(s))
    return [(a, b) for a, b in merged if b - a >= 20]


def crop_strip(img: Image.Image, y0: int, y1: int, margin: int = 10) -> Image.Image:
    return img.crop((0, max(0, y0 - margin), img.width, min(img.height, y1 + margin)))


# ---------------------------------------------------------------- text post-processing

def sanitize(body: str) -> str:
    """Stray prose on a melody line becomes a trailing ``# ?`` comment (port of reader.js sanitize)."""
    out = []
    for line in body.split("\n"):
        t = line.strip()
        if not t or t.startswith("#") or re.match(r"^(w\d*|v[2-9]w|wt)\s*:", t) or "|" not in t:
            out.append(line)
            continue
        named = _NAMED.match(t)
        prefix_len = len(named.group(0)) if named else 0
        if not named and _is_chordlyric_with_bars(t):
            out.append(line)
            continue
        bare = re.sub(r"\[[^\]]*\]|<[^>]*>", lambda m: " " * len(m.group(0)), t)
        cm = re.search(r"(^|\s)#(\s|\?|$)", bare)
        scan = bare[:cm.start()] if cm else bare
        bad = re.search(r"[　-鿿豈-﫿＀-￯]|[A-Za-z]{3,}", scan[prefix_len:])
        if not bad:
            out.append(line)
            continue
        cut = prefix_len + bad.start()
        head = t[:cut].rstrip()
        tail = re.sub(r"^\s*#\s*\??\s*", "", t[cut:]).strip()
        out.append(head + "   # ? " + tail)
    return "\n".join(out)


def extract_mst(text: str) -> str:
    m = re.search(r"```(?:mst|mustisheet|text)?\s*\n([\s\S]*?)```", text or "", re.I)
    if m:
        body = m.group(1).strip()
    else:
        hm = re.search(r"^(mst|title|key|time|\[)[^\n]*$", text or "", re.M)
        body = (text[hm.start():] if hm else (text or "")).strip()
    return sanitize(body) + "\n"


def strip_header(part: str) -> str:
    return _HEADER_LINE.sub("", part).strip() + "\n"


def join_parts(parts: list[str]) -> str:
    return re.sub(r"\n{3,}", "\n\n", "\n".join(p.rstrip("\n") + "\n" for p in parts if p.strip()))


# ---------------------------------------------------------------- pipeline

def require_images(prov: Provider) -> Provider:
    """OCR needs a vision-capable provider: refuse text-only ones instead of silently dropping the images."""
    if not prov.supports_images:
        raise ProviderUnavailable(f"provider {prov.name} 不支援圖片",
                                  "OCR 請改用支援圖片的 provider（mst ai providers 會標「圖片✓」）")
    return prov


def _call(prov: Provider, prompt: str, images: list[bytes], model: str | None, acc: dict[str, Any]) -> Completion:
    r = prov.complete(prompt, images=images, model=model)
    acc["model"] = acc.get("model") or r.model
    if r.cost_usd is not None:
        acc["cost_usd"] = round((acc.get("cost_usd") or 0) + r.cost_usd, 6)
    return r


def _read_whole(prov: Provider, png: bytes, fi: int, total: int, hint: str, model: str | None, acc: dict[str, Any]) -> str:
    note = prompts.render("ocr_page_note", index=fi + 1, total=total,
                          cont=prompts.load("ocr_page_cont") if fi > 0 else "") if total > 1 else ""
    prompt = prompts.ocr_base(fi + 1) + hint + note + "\n" + prompts.load("ocr_whole")
    part = extract_mst(_call(prov, prompt, [png], model, acc).text)
    return strip_header(part) if fi > 0 else part


def _read_strips(prov: Provider, img: Image.Image, fi: int, total: int, hint: str, model: str | None,
                 acc: dict[str, Any], progress: Progress) -> tuple[str, int]:
    strips = find_strips(img)
    small = img.copy()
    small.thumbnail((1100, 1100))
    base = prompts.ocr_base(fi + 1)
    header = extract_mst(_call(prov, base + hint + "\n" + prompts.load("ocr_strip_header"), [to_png(small)], model, acc).text)
    parts = [re.sub(r"^#\s*段落:.*$", "", header, flags=re.M).strip() + "\n"] if fi == 0 else []
    sections = [s.strip() for s in re.findall(r"^#\s*段落:\s*(.+)$", header, re.M)]
    key_line = (re.search(r"^key:.*$", header, re.M) or [""])[0] if re.search(r"^key:.*$", header, re.M) else ""
    time_line = re.search(r"^time:.*$", header, re.M)
    prev = ""
    for si, (y0, y1) in enumerate(strips):
        progress(f"第 {fi + 1} 張：讀第 {si + 1}/{len(strips)} 行…", (fi + (si + 1) / max(1, len(strips))) / total)
        ctx = prompts.render("ocr_strip_line", key_line=key_line, time_line=time_line.group(0) if time_line else "",
                             sections="、".join(sections) or "（未知）",
                             prev=prompts.render("ocr_strip_prev", prev=prev) if prev else "", index=si + 1, total=len(strips))
        part = strip_header(extract_mst(_call(prov, base + hint + ctx, [to_png(crop_strip(img, y0, y1))], model, acc).text))
        if part.strip():
            parts.append(part)
            prev = part.strip()
    return join_parts(parts), len(strips)


def _error_count(res: dict[str, Any]) -> int:
    return res["counts"]["error"] + res["counts"]["warning"]


def ocr_images(images: list[bytes], *, mode: str | None = None, hint: str = "", model: str | None = None,
               provider: str | None = None, progress: Progress | None = None) -> dict[str, Any]:
    """Run OCR on page images (same song, in order) -> {text, model, provider, per_image, issues, retried, cost_usd}."""
    cfg = config.get()["ai"]
    prov = require_images(registry.get(provider))
    validate_images(images)
    mode = mode or cfg["ocr"].get("mode", "whole")
    model = model or cfg.get("model", {}).get("ocr")
    progress = progress or (lambda msg, frac: None)
    hint_txt = prompts.render("hint", hint=hint) if hint else ""
    acc: dict[str, Any] = {}
    parts, per_image, pngs = [], [], []
    for fi, data in enumerate(images):
        progress(f"讀取圖片 {fi + 1}/{len(images)}…", fi / max(1, len(images)))
        img = load_image(data)
        png = to_png(img)
        pngs.append(png)
        try:
            if mode == "strips":
                part, n = _read_strips(prov, img, fi, len(images), hint_txt, model, acc, progress)
                per_image.append({"index": fi + 1, "mode": "strips", "strips": n, "size": list(img.size), "chars": len(part)})
            else:
                part = _read_whole(prov, png, fi, len(images), hint_txt, model, acc)
                per_image.append({"index": fi + 1, "mode": "whole", "size": list(img.size), "chars": len(part)})
        except ProviderUnavailable:  # setup problems (missing prompt / package) keep their 503
            raise
        except ProviderError as exc:  # say which page failed; keep kind + hint for the UI
            raise ProviderError(f"第 {fi + 1}/{len(images)} 張圖辨識失敗：{exc}", exc.kind, getattr(exc, "hint", "")) from exc
        parts.append(part)
    text = join_parts(parts)
    res = validate(text)
    retried, fix_error = 0, ""
    for _ in range(int(cfg["ocr"].get("retry_on_invalid", 1))):
        if not _error_count(res):
            break
        progress("驗證有問題，請模型修正一次…", 0.95)
        fix_prompt = prompts.ocr_base(1) + "\n" + prompts.render("ocr_fix", issues=summarize(res["issues"]), text=text.rstrip())
        try:
            new_text = extract_mst(_call(prov, fix_prompt, pngs, model, acc).text)
        except ProviderError as exc:  # the pages were read: return them unfixed instead of losing everything
            fix_error = f"{exc}" + (f"（{exc.hint}）" if getattr(exc, "hint", "") else "")
            break
        new_res = validate(new_text)
        retried += 1
        if _error_count(new_res) <= _error_count(res):
            text, res = new_text, new_res
    progress("完成", 1.0)
    return {"text": text, "model": acc.get("model") or model, "provider": prov.name, "per_image": per_image,
            "issues": res["issues"], "counts": res["counts"], "retried": retried, "fix_error": fix_error,
            "cost_usd": acc.get("cost_usd")}
