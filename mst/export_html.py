"""Single-file offline HTML (same layout as the frontend's own export) + optional headless PNG/PDF via Playwright.

The page embeds: the song (``#mst-embedded``), public config (``#mst-data-config``), every data table
(``#mst-data-<name>``) and the spec, with CSS/JS from static/ inlined (VexFlow too when a local copy exists).
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from . import config, datafiles
from .parser import migrate_capo_text, parse, transpose_text
from .serializer import set_header

SCRIPT_END = "</scr" + "ipt>"
EMB_OPEN = '<scr' + 'ipt id="mst-embedded" type="text/plain">'
META_STANDALONE = '<meta name="musheefact-standalone" content="1">'


def _esc_script(s: str) -> str:
    return re.sub(r"</script", r"<\\/script", s, flags=re.I)


def _json_script(sid: str, obj: Any) -> str:
    return f'<script type="application/json" id="{sid}">' + _esc_script(json.dumps(obj, ensure_ascii=False)) + SCRIPT_END


def check_key(key: str | None) -> str | None:
    """Validate a user-given key name with theory's own key grammar (``parse_key`` silently falls back to C)."""
    from . import theory as T
    if key is None:
        return None
    if not isinstance(key, str) or not T._KEY_RE.match(key.strip()):
        raise ValueError(f"不認得的調：{key!r}（例：C、F#m、Bb、Ebmaj）")
    return key.strip()


def prepare_text(text: str, key: str | None = None, capo: int | None = None) -> str:
    text = migrate_capo_text(text)[0]
    if key:
        from . import theory as T
        semis = T.key_distance(parse(text)["key"], T.parse_key(check_key(key)))
        text = transpose_text(text, semis if semis <= 6 else semis - 12)
    if capo is not None:
        text = set_header(text, "capo", str(capo))
    return text


def build_html(text: str, *, view: str | None = None, key: str | None = None, capo: int | None = None) -> str:
    static = config.path("static")
    index = static / "index.html"
    if not index.is_file():
        raise FileNotFoundError(f"找不到前端 {index}")
    html = index.read_text(encoding="utf-8")
    text = prepare_text(text, key, capo)
    cfg = config.public_subset()
    cfg.pop("ai", None)
    if view:
        cfg.setdefault("render", {})["default_view"] = view
    inject = [META_STANDALONE, EMB_OPEN + "\n" + _esc_script(text) + "\n" + SCRIPT_END, _json_script("mst-data-config", cfg)]
    for n in datafiles.DATA_NAMES:
        inject.append(_json_script(f"mst-data-{n}", datafiles.get(n)))
    spec = config.path("docs") / "MST-SPEC.md"
    if spec.is_file():
        inject.append('<script type="text/markdown" id="mst-spec">' + _esc_script(spec.read_text(encoding="utf-8")) + SCRIPT_END)
    html = html.replace("</head>", "\n".join(inject) + "\n</head>", 1)
    html = _inline_css(html, static)
    return _inline_scripts(html, static)


def _inline_css(html: str, static: Path) -> str:
    def rep(m: re.Match[str]) -> str:
        href = m.group(1)
        p = static / href
        if href.startswith("http") or not p.is_file():
            return m.group(0)
        return f"<style>/* {href} */\n" + p.read_text(encoding="utf-8") + "\n</style>"

    return re.sub(r'<link rel="stylesheet" href="([^"]+)">', rep, html)


def _vexflow_code() -> str:
    vf = config.get().get("vendor", {}).get("vexflow", {})
    p = config.ROOT / vf.get("local", "")
    return p.read_text(encoding="utf-8") if vf.get("local") and p.is_file() else ""


def _inline_scripts(html: str, static: Path) -> str:
    first = [True]
    vf = _vexflow_code()

    def rep(m: re.Match[str]) -> str:
        src = m.group(1)
        p = static / src
        if src.startswith("http") or not p.is_file():
            return m.group(0)
        code = f"<script>/* {src} */\n" + _esc_script(p.read_text(encoding="utf-8")) + "\n" + SCRIPT_END
        if first[0] and vf:
            code = "<script>/* vexflow */\n" + _esc_script(vf) + "\n" + SCRIPT_END + "\n" + code
        first[0] = False
        return code

    return re.sub(r'<script\b[^>]*\bsrc="([^"]+)"[^>]*></script>', rep, html)


def render_file(html: str, out: Path) -> Path:
    """Write .html, or render .png/.pdf with Playwright (optional dependency)."""
    out = Path(out)
    suffix = out.suffix.lower()
    if suffix in (".html", ".htm"):
        out.write_text(html, encoding="utf-8", newline="\n")
        return out
    try:
        from playwright.sync_api import sync_playwright  # type: ignore
    except ImportError as exc:
        raise RuntimeError("輸出 PNG/PDF 需要 Playwright：.venv\\Scripts\\pip install playwright && "
                           ".venv\\Scripts\\python -m playwright install chromium；或改用 -o out.html") from exc
    tmp = out.with_suffix(".tmp.html")
    tmp.write_text(html, encoding="utf-8", newline="\n")
    timeout = int(config.get().get("render", {}).get("playwright_timeout_ms", 30000))
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page()
            page.goto(tmp.resolve().as_uri(), wait_until="networkidle", timeout=timeout)
            page.wait_for_timeout(500)
            if suffix == ".pdf":
                page.pdf(path=str(out), format=config.get().get("render", {}).get("page", "A4"), print_background=True)
            else:
                page.screenshot(path=str(out), full_page=True)
            browser.close()
    finally:
        tmp.unlink(missing_ok=True)
    return out
