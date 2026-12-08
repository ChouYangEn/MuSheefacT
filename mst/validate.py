"""Song checks -> issue list (data source of the editor's verify mode, ``mst validate`` and the OCR retry).

Issue: ``{line (1-based), severity: error|warning|info, code, msg, mi?, a?, b?}``.
Parser warnings are included verbatim (same count/semantics as the JS reference parser).
"""
from __future__ import annotations

import re
from typing import Any, Iterator

from . import theory as T
from .grammar import SECTION_ATTRS, VIEWS
from .parser import Song, parse

SEVERITY_ORDER = {"error": 0, "warning": 1, "info": 2}


def _issue(line: int, severity: str, code: str, msg: str, **extra: Any) -> dict[str, Any]:
    d = {"line": line, "severity": severity, "code": code, "msg": msg}
    d.update({k: v for k, v in extra.items() if v is not None})
    return d


def _classify_warning(w: dict[str, Any]) -> tuple[str, str]:
    msg = w["msg"]
    if "mi" in w or "小節只有" in msg:
        return "error", "beats"
    if msg.startswith("歌詞比音符多"):
        return "warning", "lyrics_extra"
    if msg.startswith(("看不懂的記號", "無法解析", "tab: 看不懂")):
        return "error", "bad_token"
    return "warning", "parse"


def melody_lines(song: Song) -> Iterator[tuple[dict[str, Any], dict[str, Any]]]:
    for sec in song["sections"]:
        for line in sec["lines"]:
            if line["type"] == "melody":
                yield sec, line


def _chord_occurrences(song: Song) -> Iterator[tuple[int, str, dict[str, Any] | None]]:
    """(line 0-based, name, src) for every chord in melody / chord-lyric / tab lines."""
    for sec in song["sections"]:
        for line in sec["lines"]:
            if line["type"] == "melody":
                subs = [line] + list(line.get("voices", {}).values()) + [line[k] for k in ("rh", "lh", "bass", "tab") if line.get(k)]
                for sub in subs:
                    for mm in sub.get("measures") or []:
                        for c in mm.get("chords") or []:
                            yield sub.get("src", line["src"]), c["name"], c.get("src")
            elif line["type"] == "chordlyric":
                for seg in line["segments"]:
                    if seg.get("chord"):
                        yield line["src"], seg["chord"], seg.get("src")


def check_chords(song: Song) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    aliases = T._t()["quality_aliases"]
    for ln, name, src in _chord_occurrences(song):
        p = T.parse_chord(name)
        a = (src or {}).get("a")
        b = (src or {}).get("b")
        if p.get("unparsed"):
            out.append(_issue(ln + 1, "error", "chord_unparsed", f"看不懂的和弦：[{name}]", a=a, b=b))
            continue
        if p.get("nc"):
            continue
        q = p.get("quality") or ""
        if q and T.normalize_quality(q) == "" and q not in aliases:
            out.append(_issue(ln + 1, "warning", "chord_quality", f"和弦品質「{q}」不認得，播放時當大三和弦：[{name}]", a=a, b=b))
    return out


def check_repeats(song: Song) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    open_ln: int | None = None
    saw_close = False
    for _sec, line in melody_lines(song):
        for mi, mm in enumerate(line["measures"]):
            if mm.get("barStart") == "|:":
                if open_ln is not None and not mm.get("barStartShared"):
                    out.append(_issue(open_ln + 1, "warning", "repeat_unclosed", "反覆開始 |: 之後沒有對應的 :|"))
                open_ln = line["src"]
            if mm.get("volta") and "2" in mm["volta"] and not saw_close:
                out.append(_issue(line["src"] + 1, "warning", "volta_orphan", f"第 {mi + 1} 小節的房號 <{mm['volta']}> 前面沒有 :|", mi=mi))
            if mm.get("barEnd") in (":|", ":|:"):
                saw_close = True
                if open_ln is None and mm["barEnd"] == ":|":
                    out.append(_issue(line["src"] + 1, "info", "repeat_from_start", "這個 :| 前面沒有 |:，會從頭反覆", mi=mi))
                open_ln = line["src"] if mm["barEnd"] == ":|:" else None
    if open_ln is not None:
        out.append(_issue(open_ln + 1, "warning", "repeat_unclosed", "反覆開始 |: 之後沒有對應的 :|"))
    return out


def check_parts(song: Song) -> list[dict[str, Any]]:
    """v2..v9 / tab / rh / lh / bass must have as many measures as the melody line."""
    out: list[dict[str, Any]] = []
    for _sec, line in melody_lines(song):
        if line.get("standalone"):
            continue
        n = len(line["measures"])
        parts = dict(line.get("voices") or {})
        parts.update({k: line[k] for k in ("tab", "rh", "lh", "bass") if line.get(k)})
        for name, sub in parts.items():
            k = len(sub.get("measures") or [])
            if k != n:
                sev = "info" if k < n else "warning"  # a partial voice (first bars only) is allowed
                out.append(_issue(sub.get("src", line["src"]) + 1, sev, "part_measures",
                                  f"{name}: 有 {k} 個小節，主旋律有 {n} 個"))
    return out


def check_refs(song: Song) -> list[dict[str, Any]]:
    names = {s["name"] for s in song["sections"]}
    out = []
    for sec in song["sections"]:
        for line in sec["lines"]:
            if line["type"] == "ref" and line["section"] not in names:
                out.append(_issue(line["src"] + 1, "warning", "ref_unknown", f">> 引用的段落「{line['section']}」不存在"))
    return out


def check_header(song: Song) -> list[dict[str, Any]]:
    meta = song["meta"]
    out = []
    if not meta.get("title"):
        out.append(_issue(1, "info", "no_title", "沒有 title:"))
    key_raw = meta.get("key")
    if key_raw and T.parse_key(key_raw)["name"].lower() != re.sub(r"(min|minor)$", "m", key_raw.strip()).lower().replace("maj", "").replace("major", ""):
        out.append(_issue(1, "warning", "key_invalid", f"key: {key_raw} 看不懂，當作 C"))
    if meta.get("time") and not re.match(r"^\s*\d+\s*/\s*\d+\s*$", meta["time"]):
        out.append(_issue(1, "warning", "time_invalid", f"time: {meta['time']} 看不懂，當作 4/4"))
    if meta.get("capo-mode") and meta["capo-mode"] not in ("shape", "raise"):
        out.append(_issue(1, "warning", "capo_mode", f"capo-mode 只能是 shape 或 raise：{meta['capo-mode']}"))
    for v in meta.get("views") or []:
        if v not in VIEWS:
            out.append(_issue(1, "warning", "view_unknown", f"views: 不認得的譜型「{v}」"))
    for sec in song["sections"]:
        for k in sec.get("attrs") or {}:
            if k not in SECTION_ATTRS:
                out.append(_issue(sec.get("src", 0) + 1, "warning", "attr_unknown", f"段落屬性 @{k} 不認得"))
    return out


def check_uncertain(song: Song) -> list[dict[str, Any]]:
    return [_issue(i["line"] + 1, "info", "uncertain", f"待確認：{i['text']}", a=i.get("a"), b=i.get("b"))
            for i in song.get("issues") or []]


CHECKS = (check_chords, check_repeats, check_parts, check_refs, check_header, check_uncertain)


def validate_song(song: Song) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    for w in song["warnings"]:
        sev, code = _classify_warning(w)
        issues.append(_issue(w["line"], sev, code, w["msg"], mi=w.get("mi")))
    for check in CHECKS:
        issues.extend(check(song))
    issues.sort(key=lambda i: (i["line"], SEVERITY_ORDER[i["severity"]]))
    return issues


def validate(text: str) -> dict[str, Any]:
    """Parse + check. Returns {issues, counts, ok, warnings (parser), song_issues (# ? marks)}."""
    song = parse(text)
    issues = validate_song(song)
    counts = {s: sum(1 for i in issues if i["severity"] == s) for s in SEVERITY_ORDER}
    return {"issues": issues, "counts": counts, "ok": counts["error"] == 0, "warnings": song["warnings"],
            "uncertain": song["issues"]}


def summarize(issues: list[dict[str, Any]], severities: tuple[str, ...] = ("error", "warning")) -> str:
    """Human/AI-readable list used for the OCR 'please fix' retry prompt."""
    return "\n".join(f"- 第 {i['line']} 行：{i['msg']}" for i in issues if i["severity"] in severities)
