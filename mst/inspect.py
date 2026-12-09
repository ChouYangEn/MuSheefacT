"""Line-by-line proof-reading report: beats per measure, note→syllable pairing, chord landing points.

``mst validate`` says *whether* a file is consistent; this says *what the file means*, laid out so a human or
an AI can hold it next to the source image and compare row by row (used by the mst-ocr skill and ``mst inspect``).
"""
from __future__ import annotations

from typing import Any

from .grammar import Q
from .parser import Song, measure_ticks, parse
from .validate import validate_song


def _beats(ticks: float) -> float:
    return round(ticks / Q, 3)


def _fmt_beats(b: float) -> str:
    return str(int(b)) if b == int(b) else f"{b:g}"


def _token(lines: list[str], src: dict[str, Any] | None) -> str:
    if not src:
        return "?"
    try:
        return lines[src["ln"]][src["a"]:src.get("bExt", src["b"])]
    except (IndexError, KeyError, TypeError):
        return "?"


def _needs_lyric(n: dict[str, Any]) -> bool:
    """Notes the parser gives a syllable to: pitched, not tied-into, not inside a slur after its first note."""
    return n.get("kind") == "note" and not n.get("tiedFrom") and not n.get("slurCont")


def _syl(n: dict[str, Any], vi: int) -> str | None:
    lyr = n.get("lyric") or []
    s = lyr[vi] if vi < len(lyr) else None
    if not s:
        return None
    if s.get("ext"):
        return "-"
    if s.get("empty"):
        return "_"
    return s.get("text") or None


def _measure_report(m: dict[str, Any], lines: list[str], n_verses: int, first: bool, last: bool) -> dict[str, Any]:
    full = measure_ticks(m["time"])
    got = m.get("ticks") or 0
    if abs(got - full) < 0.5:
        beat_state = "ok"
    elif got < full and (first or last):
        beat_state = "pickup" if first else "short_end"
    elif got < full:
        beat_state = "short"
    else:
        beat_state = "over"
    notes = [n for n in m.get("notes") or [] if not n.get("grace")]
    chords = sorted(m.get("chords") or [], key=lambda c: c.get("tick", 0))
    items: list[dict[str, Any]] = []
    ci = 0
    for n in notes:
        t0, t1 = n.get("tick", 0), n.get("tick", 0) + (n.get("ticks") or 0)
        while ci < len(chords) and chords[ci].get("tick", 0) < t1 - 0.01 and not chords[ci].get("atEnd"):
            c = chords[ci]
            items.append({"chord": c["name"], "beat": _fmt_beats(_beats(c.get("tick", 0)) + 1),
                          "mid_note": c.get("tick", 0) > t0 + 0.01})
            ci += 1
        it: dict[str, Any] = {"tok": _token(lines, n.get("src")), "kind": n.get("kind"),
                              "beat": _fmt_beats(_beats(t0) + 1), "len": _fmt_beats(_beats(n.get("ticks") or 0))}
        if n_verses and _needs_lyric(n):
            it["syl"] = [_syl(n, vi) for vi in range(n_verses)]
        items.append(it)
    for c in chords[ci:]:
        items.append({"chord": c["name"], "beat": _fmt_beats(_beats(c.get("tick", 0)) + 1), "at_end": True})
    return {"time": f"{m['time']['num']}/{m['time']['den']}", "beats": _fmt_beats(_beats(got)),
            "expected": _fmt_beats(_beats(full)), "beat_state": beat_state, "items": items,
            "volta": m.get("volta"), "bar_end": m.get("barEnd"), "locked": bool(m.get("locked"))}


def inspect_song(song: Song, text: str) -> dict[str, Any]:
    lines = text.split("\n")
    melody = [(si, li) for si, sec in enumerate(song["sections"]) for li, ln in enumerate(sec["lines"]) if ln["type"] == "melody"]
    first_line = melody[0] if melody else None
    last_line = melody[-1] if melody else None
    out_lines: list[dict[str, Any]] = []
    totals = {"measures": 0, "beat_problems": 0, "lyric_gaps": 0, "lyric_extra": 0, "chords": 0}
    for si, sec in enumerate(song["sections"]):
        for li, ln in enumerate(sec["lines"]):
            src_ln = ln.get("src", 0)
            raw = lines[src_ln] if 0 <= src_ln < len(lines) else ""
            if ln["type"] == "chordlyric":
                segs = [{"chord": s.get("chord"), "text": s.get("text", "")} for s in ln.get("segments") or []]
                totals["chords"] += sum(1 for s in segs if s["chord"])
                out_lines.append({"line": src_ln + 1, "section": sec["name"], "type": "chordlyric", "segments": segs})
                continue
            if ln["type"] != "melody":
                continue
            verses = ln.get("lyrics") or []
            nv = len(verses)  # no w: line → no syllable column (instrumental)
            ms = ln.get("measures") or []
            reps = [_measure_report(m, lines, nv, (si, li) == first_line and mi == 0,
                                    (si, li) == last_line and mi == len(ms) - 1) for mi, m in enumerate(ms)]
            slots = sum(1 for m in ms for n in m.get("notes") or [] if not n.get("grace") and _needs_lyric(n))
            vrep = []
            for vi, v in enumerate(verses):
                filled = sum(1 for m in ms for n in m.get("notes") or [] if not n.get("grace") and _needs_lyric(n) and _syl(n, vi))
                extra = len(v.get("extra") or [])
                vrep.append({"line": v.get("src", 0) + 1, "slots": slots, "filled": filled, "extra": extra,
                             "extra_text": "".join(s["text"] for s in v.get("extra") or [])})
                if vi == 0 and filled < slots:
                    totals["lyric_gaps"] += 1
                if extra:
                    totals["lyric_extra"] += 1
            totals["measures"] += len(reps)
            totals["beat_problems"] += sum(1 for r in reps if r["beat_state"] in ("short", "over"))
            totals["chords"] += sum(1 for r in reps for it in r["items"] if "chord" in it)
            comment = raw.split(" #", 1)[1].strip() if " #" in raw else ""
            out_lines.append({"line": src_ln + 1, "section": sec["name"], "type": "melody", "comment": comment,
                              "measures": reps, "verses": vrep, "slots": slots})
    issues = validate_song(song)
    return {"title": song["meta"].get("title"), "key": song["key"]["name"], "time": f"{song['time']['num']}/{song['time']['den']}",
            "lines": out_lines, "totals": totals, "uncertain": len(song.get("issues") or []),
            "errors": sum(1 for i in issues if i["severity"] == "error"),
            "warnings": sum(1 for i in issues if i["severity"] == "warning")}


def inspect_text(text: str) -> dict[str, Any]:
    return inspect_song(parse(text), text)


_STATE = {"ok": "✓", "pickup": "弱起", "short_end": "尾小節", "short": "✗拍數不足", "over": "✗拍數超過"}


def human(rep: dict[str, Any]) -> str:
    """Plain-text rendering: one block per source line; chords as [G@2], notes as token/字."""
    out = [f"{rep['title'] or '(無標題)'}  key={rep['key']}  time={rep['time']}"]
    sec = None
    for ln in rep["lines"]:
        if ln["section"] != sec:
            sec = ln["section"]
            out.append(f"\n[{sec or '-'}]")
        if ln["type"] == "chordlyric":
            out.append(f"第 {ln['line']} 行（和弦歌詞）")
            out.append("  " + "  ".join(f"[{s['chord']}]{s['text']}" if s["chord"] else s["text"] for s in ln["segments"]))
            continue
        tag = f"   # {ln['comment']}" if ln["comment"] else ""
        out.append(f"第 {ln['line']} 行{tag}")
        for mi, m in enumerate(ln["measures"], 1):
            parts = []
            for it in m["items"]:
                if "chord" in it:
                    where = "小節尾" if it.get("at_end") else f"{it['beat']}拍" + ("・音中" if it.get("mid_note") else "")
                    parts.append(f"[{it['chord']}@{where}]")
                else:
                    syl = it.get("syl")
                    s = "" if syl is None else "/" + "|".join(x if x else "∅" for x in syl)
                    parts.append(f"{it['tok']}{s}")
            vol = f" <{m['volta']}>" if m.get("volta") else ""
            out.append(f"  m{mi}{vol} {m['beats']}/{m['expected']}拍 {_STATE[m['beat_state']]} : " + " ".join(parts))
        for vi, v in enumerate(ln["verses"], 1):
            mark = "✓" if v["filled"] == v["slots"] and not v["extra"] else "✗"
            extra = f"，多 {v['extra']} 字「{v['extra_text']}」" if v["extra"] else ""
            out.append(f"  歌詞{vi}（第 {v['line']} 行）{v['filled']}/{v['slots']} 個要字的音有字{extra} {mark}")
    t = rep["totals"]
    out.append(f"\n小節 {t['measures']}｜拍數錯 {t['beat_problems']}｜歌詞缺字的行 {t['lyric_gaps']}｜歌詞多字的行 {t['lyric_extra']}"
               f"｜和弦 {t['chords']}｜待確認 # ? {rep['uncertain']}｜error {rep['errors']} / warning {rep['warnings']}")
    out.append("符號：token/字（∅=該有字卻沒字，_=原譜無字，-=延續前字）；[和弦@第幾拍]；音中=和弦落在長音中間")
    return "\n".join(out)
