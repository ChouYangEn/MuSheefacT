"""Song model -> MST text (round-trip), v1 -> v2 upgrade, and small text-level helpers.

Serialisation regenerates every line from the model. Tokens inside a measure are ordered by
their source position (``src.a``) when every element has one (parsed songs: lossless order),
otherwise by tick (songs built in code). Full-line comments and blank lines are kept in
``song['trivia']`` and re-inserted at their original line numbers.
"""
from __future__ import annotations

import math
import re
from typing import Any

from .grammar import ARTIC_CHAR
from .parser import Song, parse

Frag = tuple[float | None, str]


# ---------------------------------------------------------------- tokens

def pitch_text(p: dict[str, Any]) -> str:
    o = p.get("oct") or 0
    return (p.get("acc") or "") + str(p["degree"]) + ("'" * o if o > 0 else "," * (-o))


def _dur(n: dict[str, Any]) -> str:
    return "_" * int(n.get("underscores") or 0) + (n.get("dots") or "")


def _tok_tilde(n: dict[str, Any]) -> str:
    return "~" if n.get("tie") and not n.get("tieImplied") and not n.get("tieOnExt") else ""


def _beam(n: dict[str, Any]) -> str:
    """manual beaming suffix: `=` join to the next note, `;` break after this one"""
    return {"join": "=", "break": ";"}.get(n.get("beam") or "", "")


def note_text(n: dict[str, Any]) -> str:
    """One note/rest/slash/x token as written in a melody line."""
    kind = n["kind"]
    if n.get("isExt"):
        return "-" + _tok_tilde(n)
    artic = "".join(ARTIC_CHAR.get(a, "") for a in n.get("artic") or [])
    if kind == "rest":
        return "0" + _dur(n) + artic + _beam(n)  # a rest may carry a fermata: 0^
    if kind == "slash":
        return "/" + _dur(n) + _tok_tilde(n) + _beam(n)
    if kind == "x":
        return "x" + _dur(n) + _beam(n)
    pitches = [n] + list(n.get("stacked") or [])
    return "+".join(pitch_text(p) for p in pitches) + _dur(n) + artic + _tok_tilde(n) + _beam(n)


def _grace_text(gs: list[dict[str, Any]]) -> str:
    parts = []
    for g in gs:
        pitches = [g] + list(g.get("stacked") or [])
        artic = "".join(ARTIC_CHAR.get(a, "") for a in g.get("artic") or [])
        parts.append("+".join(pitch_text(p) for p in pitches) + _dur(g) + artic)
    return "{g " + " ".join(parts) + "}"


def chord_token(name: str, optional: bool = False) -> str:
    return f"[({name})]" if optional else f"[{name}]"


# ---------------------------------------------------------------- measures

def _measure_elements(mm: dict[str, Any]) -> list[dict[str, Any]]:
    """All printable elements of a measure: {pos, tick, rank, text}."""
    els: list[dict[str, Any]] = []

    def add(text: str, src: Any, tick: float, rank: float, pos_adj: float = 0.0) -> None:
        pos = (src["a"] + pos_adj) if isinstance(src, dict) and src.get("a") is not None else None
        els.append({"text": text, "pos": pos, "tick": tick, "rank": rank})

    if mm.get("volta") and not mm.get("voltaAuto"):
        add(f"<{mm['volta']}>", mm.get("voltaSrc"), 0, -3)
    for mk in mm.get("marks") or []:
        add(f"<{mk['text']}>", mk.get("src"), mk.get("tick", 0), -2)
    for d in mm.get("directions") or []:
        add(f"<{d['text']}>", d.get("src"), math.inf if d.get("atEnd") else d.get("tick", 0), -1 if not d.get("atEnd") else 5)
    for c in mm.get("chords") or []:
        add(chord_token(c["name"], bool(c.get("optional"))), c.get("src"), math.inf if c.get("atEnd") else c.get("tick", 0), 0)
    if not mm.get("implicit"):
        _note_elements(mm, add)
    if mm.get("slurOpen"):
        add("(", mm["slurOpen"], math.inf, 6)  # dangling `(` at the end of the line
    return els


def _note_elements(mm: dict[str, Any], add: Any) -> None:
    notes = mm.get("notes") or []
    tup_first: dict[int, int] = {}
    tup_last: dict[int, int] = {}
    for i, n in enumerate(notes):
        if n.get("tuplet"):
            tid = n["tuplet"]["id"]
            tup_first.setdefault(tid, i)
            tup_last[tid] = i
    for i, n in enumerate(notes):
        if n.get("implicit"):
            continue
        src = n.get("src")
        tick = n.get("tick", 0)
        if n.get("slurStart") and not n.get("slurOpenPrev"):
            open_src = {"a": n["slurSrcA"]} if n.get("slurSrcA") is not None else src
            add("(", open_src, tick, 0.4, 0.0 if n.get("slurSrcA") is not None else -0.4)
        tp = n.get("tuplet")
        if tp and tup_first.get(tp["id"]) == i:
            den_default = 2 if tp["num"] == 3 else (4 if tp["num"] in (5, 6, 7) else 2)
            txt = "{" + str(tp["num"]) + (f":{tp['den']}" if tp.get("explicit") or tp["den"] != den_default else "")
            add(txt, src, tick, 0.5, -0.3)
        if n.get("grace"):
            add(_grace_text(n["grace"]), src, tick, 0.6, -0.2)
        add(note_text(n), src, tick, 1)
        ext_src = n.get("extSrc") or []
        ext_ticks = n.get("extTicks") or []
        for k in range(int(n.get("ext") or 0)):
            es = ext_src[k] if k < len(ext_src) else None
            et = ext_ticks[k] if k < len(ext_ticks) else tick + n.get("head", 0)
            last = k == int(n["ext"]) - 1
            add("-" + ("~" if last and n.get("tieOnExt") else ""), es, et, 1)
        end_src = None
        if src:
            end_src = {"a": (src.get("bExt") or src["b"])}
        end_tick = tick + n.get("ticks", 0) - 0.01
        if tp and tup_last.get(tp["id"]) == i:
            add("}", end_src, end_tick, 2, 0.1)
        if n.get("slurEnd"):
            if n.get("slurEndA") is not None:
                add(")", {"a": n["slurEndA"]}, end_tick, 2.1)
            else:
                add(")", end_src, end_tick, 2.1, 0.2)


def _order(els: list[dict[str, Any]]) -> list[str]:
    if all(e["pos"] is not None for e in els):
        return [e["text"] for e in sorted(els, key=lambda e: e["pos"])]
    return [e["text"] for e in sorted(els, key=lambda e: (e["tick"], e["rank"]))]


def melody_text(line: dict[str, Any]) -> str:
    """Regenerate the body of a melody line (no leading name, no comment)."""
    toks: list[str] = []
    for mm in line.get("measures") or []:
        if mm.get("barStart") and not mm.get("barStartShared"):
            toks.append(mm["barStart"])
        toks.extend(_order(_measure_elements(mm)))
        if mm.get("barEnd"):
            toks.append(mm["barEnd"])
    return _join(toks)


def _join(toks: list[str]) -> str:
    """Join tokens with spaces; a tuplet's closing ``}`` sticks to the previous token."""
    out = ""
    for t in toks:
        out += t if (t == "}" and out) else ((" " if out else "") + t)
    return out


def tab_note_text(n: dict[str, Any]) -> str:
    if n["kind"] == "rest":
        return (n.get("symbol") or "0") + _dur(n)
    parts = [f"x:{s['string']}" if s.get("mute") else f"{s['string']}:{s['fret']}" for s in n["strings"]]
    return "+".join(parts) + _dur(n) + (n.get("tech") or "") + _tok_tilde(n)


def tab_text(tab: dict[str, Any]) -> str:
    toks: list[str] = []
    for mm in tab.get("measures") or []:
        if mm.get("barStart") and not mm.get("barStartShared"):
            toks.append(mm["barStart"])
        els: list[tuple[float, str]] = []
        for c in mm.get("chords") or []:
            els.append(((c.get("src") or {}).get("a", c.get("tick", 0)), chord_token(c["name"])))
        for n in mm.get("notes") or []:
            a = (n.get("src") or {}).get("a", n.get("tick", 0))
            els.append((a, tab_note_text(n)))
            for k, es in enumerate(n.get("extSrc") or [{"a": a + 0.5 + j} for j in range(n.get("ext", 0))]):
                last = k == int(n.get("ext", 0)) - 1
                els.append((es["a"], "-" + ("~" if last and n.get("tieOnExt") else "")))
        toks.extend(t for _, t in sorted(els, key=lambda e: e[0]))
        if mm.get("barEnd"):
            toks.append(mm["barEnd"])
    return " ".join(toks)


# ---------------------------------------------------------------- lines

def _with_comment(text: str, obj: dict[str, Any]) -> str:
    c = obj.get("comment")
    if isinstance(c, dict) and c.get("raw"):
        return text + (c.get("gap") or " ") + c["raw"]
    return text


def section_header_text(sec: dict[str, Any]) -> str:
    parts = [sec.get("name") or ""]
    if (sec.get("repeat") or 1) > 1:
        parts.append(f"x{sec['repeat']}")
    attr_lines = sec.get("attrLines") or {}
    for k, v in (sec.get("attrs") or {}).items():
        if k in attr_lines:
            continue
        parts.append(f"@{k}={_fmt_val(v)}")
    return "[" + " ".join(p for p in parts if p) + "]"


def _fmt_val(v: Any) -> str:
    if isinstance(v, float):
        return repr(v).rstrip("0").rstrip(".") if not v.is_integer() else str(int(v))
    return str(v)


def chordlyric_text(line: dict[str, Any]) -> str:
    out = []
    for seg in line.get("segments") or []:
        if seg.get("chord") is not None:
            out.append(chord_token(seg["chord"], bool(seg.get("optional"))))
        out.append(seg.get("text") or "")
    return "".join(out)


def _line_frags(line: dict[str, Any]) -> list[Frag]:
    t = line["type"]
    src = line.get("src")
    frags: list[Frag] = []
    if t == "melody":
        if not line.get("standalone"):
            frags.append((src, _with_comment(melody_text(line), line)))
        frags.extend(_attached_frags(line))
    elif t == "chordlyric":
        frags.append((src, _with_comment(chordlyric_text(line), line)))
        frags.extend(_attached_frags(line))
    elif t == "text":
        frags.append((src, _with_comment(line.get("text", ""), line)))
    elif t == "raw":
        frags.append((src, _with_comment(f"{line['name']}: {line.get('text', '')}".rstrip(), line)))
    elif t == "ref":
        rep = line.get("repeat") or 1
        frags.append((src, _with_comment(f">> {line['section']}" + (f" x{rep}" if rep > 1 else ""), line)))
    return frags


def _verse_text(label: str, verse: dict[str, Any]) -> str:
    text = verse.get("text")
    if text is None:
        text = " ".join(s.get("raw") or s.get("text") or ("-" if s.get("ext") else "_") for s in verse.get("syl") or [])
    return _with_comment(f"{label}: {text}".rstrip(), verse)


def _attached_frags(line: dict[str, Any]) -> list[Frag]:
    frags: list[Frag] = []
    for vi, verse in enumerate(line.get("lyrics") or []):
        frags.append((verse.get("src"), _verse_text(verse.get("label") or "w", verse)))
    for wt in line.get("translations") or []:
        frags.append((wt.get("src"), _with_comment(f"wt: {wt.get('text', '')}".rstrip(), wt)))
    for name, voice in sorted((line.get("voices") or {}).items()):
        frags.append((voice.get("src"), _with_comment(f"{name}: {melody_text(voice)}", voice)))
        for verse in voice.get("lyrics") or []:
            frags.append((verse.get("src"), _verse_text(verse.get("label") or name + "w", verse)))
    if line.get("tab"):
        frags.append((line["tab"].get("src"), _with_comment(f"tab: {tab_text(line['tab'])}", line["tab"])))
    for name in ("rh", "lh", "bass"):
        if line.get(name):
            frags.append((line[name].get("src"), _with_comment(f"{name}: {melody_text(line[name])}", line[name])))
    osrc = line.get("overrideSrc") or {}
    ocom = line.get("overrideComment") or {}
    for k in ("strum", "arp"):
        if line.get(k):
            frags.append((osrc.get(k), _with_comment(f"{k}: {line[k]}", {"comment": ocom.get(k)})))
    return frags


def _header_frags(song: Song) -> list[Frag]:
    meta = song.get("meta") or {}
    frags: list[Frag] = []
    for e in song.get("headerLines") or []:
        k, v = e["key"], e["value"]
        cur = meta.get(k.lower())
        if k.lower() not in ("chord",) and isinstance(cur, str) and cur != v:
            v = cur
        frags.append((e.get("src"), _with_comment(f"{k}: {v}".rstrip() if v else f"{k}:", e)))
    return frags


def _section_frags(sec: dict[str, Any]) -> list[Frag]:
    frags: list[Frag] = []
    if not sec.get("implicit"):
        frags.append((sec.get("src"), _with_comment(section_header_text(sec), sec)))
    for k, ln in (sec.get("attrLines") or {}).items():
        frags.append((ln, _with_comment(f"{k}: {sec['attrs'][k]}", {"comment": (sec.get("attrComments") or {}).get(k)})))
    for line in sec.get("lines") or []:
        frags.extend(_line_frags(line))
    return frags


# ---------------------------------------------------------------- song

def serialize(song: Song) -> str:
    """Song -> MST text (ends with a newline)."""
    frags: list[Frag] = _header_frags(song)
    for sec in song.get("sections") or []:
        if not sec.get("implicit") and frags and sec.get("src") is None:
            frags.append((None, ""))
        frags.extend(_section_frags(sec))
    keyed: list[tuple[float, int, str]] = []
    prev = -1.0
    for i, (ln, text) in enumerate(frags):
        k = float(ln) if ln is not None else prev + 0.001
        prev = k
        keyed.append((k, i, text))
    trivia = song.get("trivia") or {}
    for c in trivia.get("comments") or []:
        keyed.append((float(c["ln"]), -1, c["text"]))
    for b in trivia.get("blank") or []:
        keyed.append((float(b), -1, ""))
    keyed.sort(key=lambda x: (x[0], x[1]))
    return "\n".join(t for _, _, t in keyed) + "\n"


def roundtrip(text: str) -> str:
    return serialize(parse(text))


def normalize_ws(text: str) -> str:
    """Strip trailing whitespace per line and trailing blank lines (round-trip comparison)."""
    lines = [ln.rstrip() for ln in text.replace("\r", "").split("\n")]
    while lines and not lines[-1]:
        lines.pop()
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------- text helpers

_MST_LINE = re.compile(r"^\s*mst\s*:", re.M)


def upgrade_v1_to_v2(text: str) -> str:
    """Add ``mst: 2`` as the first line of a v1 file (everything else is v2-compatible)."""
    if _MST_LINE.search(text):
        return text
    return "mst: 2\n" + text


def set_header(text: str, key: str, value: str | None) -> str:
    """Set/replace (or remove when value is None) a header ``key: value`` line in MST text."""
    lines = text.split("\n")
    pat = re.compile(r"^\s*" + re.escape(key) + r"\s*:", re.I)
    first_section = next((i for i, ln in enumerate(lines) if re.match(r"^\s*\[[^\]|]+\]\s*$", ln)), len(lines))
    for i in range(first_section):
        if pat.match(lines[i]):
            if value is None:
                del lines[i]
            else:
                lines[i] = f"{key}: {value}"
            return "\n".join(lines)
    if value is None:
        return text
    insert_at = 0
    for i in range(first_section):
        if re.match(r"^\s*[A-Za-z_][\w-]*\s*:", lines[i]):
            insert_at = i + 1
    lines.insert(insert_at, f"{key}: {value}")
    return "\n".join(lines)


def fmt(text: str, upgrade: bool = False) -> str:
    """Normalise MST text (parse -> serialise); optionally upgrade to v2."""
    out = serialize(parse(text))
    return upgrade_v1_to_v2(out) if upgrade else out
