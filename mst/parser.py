"""MST text -> Song model (port of reference parser.js + MST v2 features).

The output is a JSON-serialisable dict whose shape is described by schemas/song.schema.json.
The parser never raises on bad input: problems become ``song['warnings']`` entries and bad
tokens are skipped. Every token carries ``src = {ln, a, b}`` (0-based line, char range;
Python code-point indices).
"""
from __future__ import annotations

import math
import re
from typing import Any, Callable

from . import theory as T
from .grammar import (
    ARTIC, BAR_RE, CJK_RE, COMMENT_RE, DYNAMICS, EXT_RE, FLOAT_ATTRS, FW_ALNUM_RE, FW_PUNCT_RE,
    GRACE_RE, HEADER_KEYS, INT_ATTRS, LOCK_RE, NOTE_RE, OPEN_RE, OTTAVA_RE,
    PITCH_RE, PUNCT_RE, Q, RAW_BREAK, RAW_LINE_NAMES, SLASH_RE, STACK_RE, STRUCTURE_DIRS, TAB_RE,
    TAB_REST_RE, TAG_RE, TEMPO_DIR_RE, TIMESIG_RE, TUPLET_RE, VOLTA_RE, X_RE,
)

Song = dict[str, Any]
Warn = Callable[..., None]


def jsround(x: float) -> int:
    return int(math.floor(x + 0.5))


def num(x: float) -> int | float:
    """Integral floats -> int (keeps JSON identical to the JS port)."""
    if isinstance(x, float) and x.is_integer():
        return int(x)
    return x


# ---------------------------------------------------------------- tokenizer

def tokenize_melody(s: str, base: int = 0) -> list[dict[str, Any]]:
    """Melody-line tokens with ``a``/``b`` = char range (offset by ``base``)."""
    toks: list[dict[str, Any]] = []
    i, n = 0, len(s)

    def push(tok: dict[str, Any], a: int, b: int) -> None:
        tok["a"], tok["b"] = base + a, base + b
        toks.append(tok)

    while i < n:
        ch = s[i]
        if ch.isspace():
            i += 1
            continue
        if ch in "[<":
            close = "]" if ch == "[" else ">"
            j = s.find(close, i)
            if j < 0:
                push({"t": "err", "v": s[i:]}, i, n)
                break
            push({"t": "chord" if ch == "[" else "dir", "v": s[i + 1:j].strip()}, i, j + 1)
            i = j + 1
            continue
        if ch in "()}":
            push({"t": ch}, i, i + 1)
            i += 1
            continue
        if ch == "{":
            m = TUPLET_RE.match(s[i:])
            if m:
                push({"t": "{", "num": int(m.group(1)), "den": int(m.group(2)) if m.group(2) else None}, i, i + len(m.group(0)))
                i += len(m.group(0))
                continue
            g = GRACE_RE.match(s[i:])
            if g:
                push({"t": "{g"}, i, i + len(g.group(0)))
                i += len(g.group(0))
                continue
            push({"t": "err", "v": "{"}, i, i + 1)
            i += 1
            continue
        if ch in "|:":
            m = BAR_RE.match(s[i:])
            if m:
                push({"t": "bar", "v": m.group(1)}, i, i + len(m.group(1)))
                i += len(m.group(1))
                continue
        j = i
        while j < n and not RAW_BREAK.match(s[j]):
            j += 1
        if j == i:
            j = i + 1
        push({"t": "raw", "v": s[i:j]}, i, j)
        i = j
    return toks


def split_comment(raw: str) -> dict[str, Any]:
    """Split a trailing ``# comment`` off a line (``#4`` accidentals are not comments)."""
    m = COMMENT_RE.search(raw)
    if not m:
        return {"body": raw, "comment": None}
    at = m.start() + len(m.group(1))
    txt = raw[at + 1:]
    q = re.match(r"^\s*\?\s*", txt)
    text = (txt[len(q.group(0)):] if q else txt).strip()
    return {"body": raw[:at], "comment": {"a": at, "b": len(raw), "text": text, "uncertain": bool(q), "raw": raw[at:]}}


def head_ticks(underscores: str, dots: str) -> float:
    t = Q / (2 ** len(underscores))
    if len(dots) == 1:
        t *= 1.5
    elif len(dots) >= 2:
        t *= 1.75
    return num(t)


def parse_time(s: str | None) -> dict[str, int]:
    m = re.match(r"^(\d+)\s*/\s*(\d+)$", (s or "4/4").strip())
    if not m or not time_valid(int(m.group(1)), int(m.group(2))):
        return {"num": 4, "den": 4}
    return {"num": int(m.group(1)), "den": int(m.group(2))}


def time_valid(num: int, den: int) -> bool:
    """A usable time signature: at least one beat, denominator a power of two (``4/0`` would divide by zero)."""
    return num >= 1 and den >= 1 and den & (den - 1) == 0


def bad_time(s: Any) -> bool:
    """``n/d`` written with numbers that :func:`time_valid` rejects (parse_time falls back to 4/4)."""
    m = re.match(r"^(\d+)\s*/\s*(\d+)$", str(s or "").strip())
    return bool(m) and not time_valid(int(m.group(1)), int(m.group(2)))


_BAD_TIME_MSG = "拍號 {} 不合理（拍數至少 1、分母要是 2 的次方），當作 4/4"


def measure_ticks(time: dict[str, int]) -> float:
    return num(time["num"] * (Q * 4 / time["den"]))


def _parse_int(v: Any) -> int | None:
    m = re.match(r"^\s*([+-]?\d+)", str(v or ""))
    return int(m.group(1)) if m else None


# ---------------------------------------------------------------- lyrics

def _is_punct(c: str) -> bool:
    return bool(PUNCT_RE.match(c)) or (bool(FW_PUNCT_RE.match(c)) and not FW_ALNUM_RE.match(c))


def split_lyrics(s: str, base: int = 0) -> list[dict[str, Any]]:
    """Lyric syllables with a/b = char range in the line."""
    out: list[dict[str, Any]] = []
    for wm in re.finditer(r"\S+", s):
        w, off = wm.group(0), base + wm.start()
        if w == "-":
            out.append({"text": "", "ext": True, "a": off, "b": off + 1})
            continue
        if w == "_":
            out.append({"text": "", "empty": True, "a": off, "b": off + 1})
            continue
        if (out and not out[-1].get("ext") and not out[-1].get("empty") and all(_is_punct(c) for c in w)
                and not OPEN_RE.search(w)):
            # standalone punctuation (`我來 ， 了`, `love , joy`) belongs to the previous syllable
            out[-1]["text"] += w
            out[-1]["b"] = off + len(w)
            continue
        if "+" in w and len(w) > 1:
            out.append({"text": w.replace("+", ""), "raw": w, "a": off, "b": off + len(w), "force": w.startswith("=")})
            continue
        if w.startswith("=") and len(w) > 1:
            out.append({"text": w[1:], "raw": w, "a": off, "b": off + len(w), "force": True})
            continue
        if re.search(r"[A-Za-z]-[A-Za-z]", w) and not CJK_RE.search(w):
            parts = w.split("-")
            p0 = off
            for i, p in enumerate(parts):
                last = i == len(parts) - 1
                out.append({"text": p if last else p + "-", "a": p0, "b": p0 + len(p) + (0 if last else 1)})
                p0 += len(p) + 1
            continue
        if not CJK_RE.search(w):
            out.append({"text": w, "a": off, "b": off + len(w)})
            continue
        _split_cjk_word(w, off, out)
    return out


def _split_cjk_word(w: str, off: int, out: list[dict[str, Any]]) -> None:
    start_len = len(out)
    st: dict[str, Any] = {"buf": "", "prefix": "", "bufA": 0, "prefixA": -1}
    pos = off

    def flush() -> None:
        if st["buf"]:
            out.append({"text": st["prefix"] + st["buf"], "a": st["prefixA"] if st["prefixA"] >= 0 else st["bufA"], "b": pos})
            st.update(buf="", prefix="", prefixA=-1)

    for c in w:
        if OPEN_RE.match(c):
            flush()
            if st["prefixA"] < 0:
                st["prefixA"] = pos
            st["prefix"] += c
            pos += 1
            continue
        if _is_punct(c):
            if st["buf"]:
                st["buf"] += c
            elif len(out) > start_len and not st["prefix"]:
                out[-1]["text"] += c
                out[-1]["b"] = pos + 1
            else:
                if st["prefixA"] < 0:
                    st["prefixA"] = pos
                st["prefix"] += c
            pos += 1
            continue
        if CJK_RE.match(c):
            flush()
            out.append({"text": st["prefix"] + c, "a": st["prefixA"] if st["prefixA"] >= 0 else pos, "b": pos + 1})
            st.update(prefix="", prefixA=-1)
        else:
            if not st["buf"]:
                st["bufA"] = pos
            st["buf"] += c
        pos += 1
    flush()
    if st["prefix"]:
        if len(out) > start_len:
            out[-1]["text"] += st["prefix"]
            out[-1]["b"] = pos
        else:
            out.append({"text": st["prefix"], "a": st["prefixA"], "b": pos})


# ---------------------------------------------------------------- chord-lyric lines

def chord_ref(inner: str) -> tuple[str, bool]:
    """``(G)`` -> ('G', optional=True) for v2 optional chords."""
    m = re.match(r"^\((.+)\)$", inner)
    if m:
        return m.group(1).strip(), True
    return inner, False


def parse_chord_lyric_line(s: str, base: int = 0) -> list[dict[str, Any]]:
    segs: list[dict[str, Any]] = []
    last, chord, csrc, opt = 0, None, None, False
    for m in re.finditer(r"\[([^\]]*)\]", s):
        text = s[last:m.start()]
        if text or chord is not None:
            segs.append(_seg(chord, text, csrc, base + last, base + m.start(), opt))
        chord, opt = chord_ref(m.group(1).strip())
        csrc = {"a": base + m.start(), "b": base + m.end()}
        last = m.end()
    segs.append(_seg(chord, s[last:], csrc, base + last, base + len(s), opt))
    if segs and segs[0]["chord"] is None and segs[0]["text"] == "":
        segs.pop(0)
    return segs


def _seg(chord: str | None, text: str, csrc: Any, a: int, b: int, opt: bool) -> dict[str, Any]:
    seg = {"chord": chord, "text": text, "src": csrc, "textSrc": {"a": a, "b": b}}
    if opt:
        seg["optional"] = True
    return seg


# ---------------------------------------------------------------- comments / tags

def _comment_tags(comment: dict[str, Any] | None) -> dict[str, Any]:
    """Extract ``@src image=1 line=2`` / ``@ai conf=0.7 model=x`` from a comment."""
    out: dict[str, Any] = {}
    if not comment:
        return out
    for m in TAG_RE.finditer(comment["text"]):
        kv: dict[str, Any] = dict(re.findall(r"([\w.-]+)=(\S+)", m.group(2)))
        for k, v in list(kv.items()):
            if re.match(r"^-?\d+$", v):
                kv[k] = int(v)
            elif re.match(r"^-?\d*\.\d+$", v):
                kv[k] = float(v)
        out["origin" if m.group(1) == "src" else "ai"] = kv
    if out:
        comment["text"] = TAG_RE.sub("", comment["text"]).strip()
    return out


# ---------------------------------------------------------------- main parse

class _Ctx:
    """Mutable parse state shared across lines."""

    def __init__(self, song: Song) -> None:
        self.song = song
        self.section: dict[str, Any] | None = None
        self.last_melody: dict[str, Any] | None = None
        self.last_line: dict[str, Any] | None = None
        self.state: dict[str, Any] = {"tiePending": False, "inSlur": False, "slurFirst": False, "lastPitchNote": None,
                                      "noteId": 0, "uncertain": False, "curTime": {"num": 4, "den": 4}, "ottava": 0,
                                      "headerTime": {"num": 4, "den": 4}, "pendingTimeChange": False}

    def warn(self, ln: int, msg: str, extra: dict[str, Any] | None = None) -> None:
        w = {"line": ln + 1, "msg": msg}
        w.update(extra or {})
        self.song["warnings"].append(w)

    def ensure_section(self, ln: int) -> dict[str, Any]:
        if self.section is None:
            self.section = {"name": "", "repeat": 1, "attrs": {}, "lines": [], "src": ln, "implicit": True}
            self.song["sections"].append(self.section)
        return self.section


def new_song() -> Song:
    return {"format": 1, "meta": {"chords": {}, "extra": {}}, "headerLines": [], "sections": [], "warnings": [],
            "issues": [], "notesCount": 0, "trivia": {"comments": [], "blank": []}}


def parse(text: str) -> Song:
    """Parse MST text into a Song dict (never raises)."""
    song = new_song()
    ctx = _Ctx(song)
    lines = (text or "").lstrip("﻿").replace("\r", "").split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    song["lineCount"] = len(lines)
    for ln, raw0 in enumerate(lines):
        try:
            _parse_line(ctx, ln, raw0)
        except Exception as exc:  # defensive: the parser must never raise
            ctx.warn(ln, f"解析錯誤：{exc}")
    _post_meta(song, ctx)
    try:
        finalize(song, ctx.warn)
    except Exception as exc:  # pragma: no cover - defensive
        ctx.warn(0, f"解析錯誤：{exc}")
    _clean_numbers(song)
    return song


def _parse_line(ctx: _Ctx, ln: int, raw0: str) -> None:
    song = ctx.song
    if not raw0.strip():
        song["trivia"]["blank"].append(ln)
        return
    sc = split_comment(raw0)
    raw = sc["body"]
    line = raw.strip()
    col0 = raw.find(line) if line else 0
    com = sc["comment"]
    tags = _comment_tags(com)
    lock_m = LOCK_RE.match(com["text"]) if com and not com["uncertain"] else None
    locked_line = bool(lock_m and not lock_m.group(2).strip())
    locked_measures = ([int(x) for x in re.split(r"[\s,]+", lock_m.group(2).strip()) if x]
                       if lock_m and lock_m.group(2).strip() else None)
    trailing = None
    if com:
        if com["uncertain"]:
            song["issues"].append({"line": ln, "text": com["text"] or "?", "kind": "uncertain", "a": com["a"], "b": com["b"],
                                   "trailing": bool(line)})
        if not line:
            song["trivia"]["comments"].append({"ln": ln, "text": raw0.strip()})
            if com["uncertain"]:
                ctx.state["uncertain"] = com["text"] or "?"
            return
        gap = raw[len(raw.rstrip()):]
        trailing = {"gap": gap if gap else " ", "raw": com["raw"]}
    info = {"ln": ln, "line": line, "col0": col0, "com": com, "tags": tags, "locked": locked_line,
            "lockedMeasures": locked_measures, "trailing": trailing}
    for handler in _HANDLERS:
        if handler(ctx, info):
            return


def _attach_meta(obj: dict[str, Any], info: dict[str, Any]) -> None:
    if info["trailing"]:
        obj["comment"] = info["trailing"]
    for k, v in info["tags"].items():
        obj[k] = v


def _h_section(ctx: _Ctx, info: dict[str, Any]) -> bool:
    m = re.match(r"^\[([^\[\]]+)\]$", info["line"])
    if not m or "|" in info["line"]:
        return False
    name, attrs = _parse_section_attrs(m.group(1).strip())
    repeat = 1
    rm = re.match(r"^(.*?)\s+[xX×]\s*(\d+)$", name)
    if rm:
        name, repeat = rm.group(1).strip(), int(rm.group(2))
    sec = {"name": name, "repeat": repeat, "attrs": attrs, "lines": [], "src": info["ln"]}
    _attach_meta(sec, info)
    # section-local time signature (@time=); a section without one goes back to the header's
    st = ctx.state
    if attrs.get("time") and bad_time(attrs["time"]):
        ctx.warn(info["ln"], _BAD_TIME_MSG.format(attrs["time"]))
    new_time = parse_time(str(attrs["time"])) if attrs.get("time") else st["headerTime"]
    if new_time != st["curTime"]:
        st["pendingTimeChange"] = True
    st["curTime"] = new_time
    ctx.section = sec
    ctx.song["sections"].append(sec)
    ctx.last_melody = ctx.last_line = None
    return True


_ATTR_RE = re.compile(r"(?:^|\s)@([A-Za-z][\w-]*)=(\S+)")


def _parse_section_attrs(s: str) -> tuple[str, dict[str, Any]]:
    attrs: dict[str, Any] = {}
    for m in _ATTR_RE.finditer(s):
        k, v = m.group(1).lower(), m.group(2)
        if k in INT_ATTRS and re.match(r"^-?\d+$", v):
            attrs[k] = int(v)
        elif k in FLOAT_ATTRS and re.match(r"^-?\d*\.?\d+$", v):
            attrs[k] = float(v)
        else:
            attrs[k] = v
    return _ATTR_RE.sub("", s).strip(), attrs


def _h_ref(ctx: _Ctx, info: dict[str, Any]) -> bool:
    m = re.match(r"^>>\s*(.+?)(?:\s+[xX×]\s*(\d+))?$", info["line"])
    if not m:
        return False
    ref = {"type": "ref", "section": m.group(1).strip(), "repeat": int(m.group(2)) if m.group(2) else 1, "src": info["ln"]}
    _attach_meta(ref, info)
    ctx.ensure_section(info["ln"])["lines"].append(ref)
    ctx.last_melody = ctx.last_line = None
    return True


def _verse(text: str, info: dict[str, Any], m: re.Match[str]) -> dict[str, Any]:
    base = info["col0"] + len(m.group(0)) - len(text)
    return {"syl": split_lyrics(text, base), "src": info["ln"], "end": info["col0"] + len(info["line"]), "base": base,
            "text": text}


def _h_lyrics(ctx: _Ctx, info: dict[str, Any]) -> bool:
    m = re.match(r"^(w|w\d+)\s*:\s?(.*)$", info["line"])
    if not m:
        return False
    lm = ctx.last_melody
    if not lm:
        ctx.warn(info["ln"], "歌詞行 w: 前面沒有旋律行")
        return True
    verse = _verse(m.group(2), info, m)
    verse["label"] = m.group(1)
    _attach_meta(verse, info)
    lm["lyrics"].append(verse)
    com = info["com"]
    if com and com["uncertain"]:
        lm["uncertain"] = lm.get("uncertain") or com["text"] or "?"
    if info["locked"]:
        lm["locked"] = True
    return True


def _h_voice_lyrics(ctx: _Ctx, info: dict[str, Any]) -> bool:
    m = re.match(r"^(v[2-9])w\s*:\s?(.*)$", info["line"])
    if not m:
        return False
    lm = ctx.last_melody
    voice = lm["voices"].get(m.group(1)) if lm else None
    if not voice:
        ctx.warn(info["ln"], f"{m.group(1)}w: 前面沒有 {m.group(1)} 行")
        return True
    verse = _verse(m.group(2), info, m)
    verse["label"] = m.group(1) + "w"
    _attach_meta(verse, info)
    voice["lyrics"].append(verse)
    return True


def _h_translation(ctx: _Ctx, info: dict[str, Any]) -> bool:
    m = re.match(r"^wt\s*:\s?(.*)$", info["line"])
    if not m:
        return False
    target = ctx.last_line
    if not target:
        ctx.warn(info["ln"], "wt: 前面沒有旋律行或和弦歌詞行")
        return True
    wt = {"text": m.group(1), "src": info["ln"]}
    _attach_meta(wt, info)
    target.setdefault("translations", []).append(wt)
    return True


def _h_sub_melody(ctx: _Ctx, info: dict[str, Any]) -> bool:
    m = re.match(r"^(v[2-9]|rh|lh|bass)\s*:\s?(.*)$", info["line"])
    if not m:
        return False
    name, body = m.group(1), m.group(2)
    lm = ctx.last_melody
    if not lm:
        if name.startswith("v"):
            ctx.warn(info["ln"], f"{name}: 前面沒有旋律行")
            return True
        lm = _standalone(ctx, info)
    sub_state = {"tiePending": False, "inSlur": False, "slurFirst": False, "noteId": 0, "curTime": ctx.state["curTime"],
                 "lastPitchNote": None, "ottava": 0}
    col = info["col0"] + len(m.group(0)) - len(body)
    sub = parse_melody_line(body, info["ln"], ctx.song, sub_state, ctx.warn, True, col)
    sub["lyrics"] = []
    sub["name"] = name
    _attach_meta(sub, info)
    if name.startswith("v"):
        lm["voices"][name] = sub
    else:
        lm[name] = sub
    return True


def _standalone(ctx: _Ctx, info: dict[str, Any]) -> dict[str, Any]:
    """A melody-less line holder for tab:/rh:/lh:/bass: lines in a section without melody."""
    lm = {"type": "melody", "standalone": True, "measures": [], "lyrics": [], "voices": {}, "src": info["ln"],
          "text": "", "col0": info["col0"], "end": info["col0"]}
    ctx.ensure_section(info["ln"])["lines"].append(lm)
    ctx.last_melody = ctx.last_line = lm
    return lm


def _h_tab(ctx: _Ctx, info: dict[str, Any]) -> bool:
    m = re.match(r"^tab\s*:\s?(.*)$", info["line"])
    if not m:
        return False
    lm = ctx.last_melody or _standalone(ctx, info)
    col = info["col0"] + len(m.group(0)) - len(m.group(1))
    tab = parse_tab_line(m.group(1), info["ln"], ctx.warn, col)
    _attach_meta(tab, info)
    lm["tab"] = tab
    return True


def _h_raw(ctx: _Ctx, info: dict[str, Any]) -> bool:
    m = re.match(r"^(" + "|".join(RAW_LINE_NAMES) + r")\s*:\s?(.*)$", info["line"])
    if not m:
        return False
    raw = {"type": "raw", "name": m.group(1), "text": m.group(2), "src": info["ln"]}
    _attach_meta(raw, info)
    ctx.ensure_section(info["ln"])["lines"].append(raw)
    return True


def _h_override(ctx: _Ctx, info: dict[str, Any]) -> bool:
    m = re.match(r"^(strum|arp)\s*:\s*(.*)$", info["line"])
    if not m or not ctx.song["sections"] or "|" in info["line"]:
        return False
    k, v = m.group(1), m.group(2).strip()
    target = ctx.last_line
    if target is not None:
        target[k] = v
        target.setdefault("overrideSrc", {})[k] = info["ln"]
        if info["trailing"]:
            target.setdefault("overrideComment", {})[k] = info["trailing"]
    else:
        sec = ctx.ensure_section(info["ln"])
        sec["attrs"][k] = v
        sec.setdefault("attrLines", {})[k] = info["ln"]
        if info["trailing"]:
            sec.setdefault("attrComments", {})[k] = info["trailing"]
    return True


def _h_header(ctx: _Ctx, info: dict[str, Any]) -> bool:
    line = info["line"]
    m = re.match(r"^([A-Za-z_][\w-]*)\s*:\s*(.*)$", line)
    if not m or "|" in line or line.startswith("["):
        return False
    song, k, v = ctx.song, m.group(1).lower(), m.group(2).strip()
    entry: dict[str, Any] = {"key": m.group(1), "value": v, "src": info["ln"]}
    if info["trailing"]:
        entry["comment"] = info["trailing"]
    if song["sections"]:
        return False  # header keys only before the first section (spec §1); later it is a text line
    if k in HEADER_KEYS:
        song["headerLines"].append(entry)
        if k == "chord":
            _header_chord(ctx, info["ln"], v)
        else:
            song["meta"][k] = v
            if k == "time":
                if bad_time(v):
                    ctx.warn(info["ln"], _BAD_TIME_MSG.format(v))
                ctx.state["curTime"] = ctx.state["headerTime"] = parse_time(v)
        return True
    song["headerLines"].append(entry)
    song["meta"]["extra"][k] = v
    return True


def _header_chord(ctx: _Ctx, ln: int, v: str) -> None:
    cm = re.match(r"^([^=]+?)\s*=\s*([xX0-9\-\s]+?)(?:\s+(.*))?$", v)
    if not cm:
        ctx.warn(ln, "chord: 格式錯誤（例 chord: Bm7 = x24232）")
        return
    spec: dict[str, Any] = {"frets": re.sub(r"[\s\-]", "", cm.group(2)).lower()}
    for opt in (cm.group(3) or "").split():
        om = re.match(r"^(f|b|fingers|base)=(\S+)$", opt)
        if om:
            if om.group(1)[0] == "f":
                spec["fingers"] = om.group(2).lower()
            else:
                spec["base"] = _parse_int(om.group(2)) or 1
        elif opt.startswith("@") and len(opt) > 1:
            spec["instrument"] = opt[1:]
    name = cm.group(1).strip()
    if spec.get("instrument"):
        ctx.song["meta"]["chords"].setdefault("@" + spec["instrument"], {})[name] = spec
    else:
        ctx.song["meta"]["chords"][name] = spec


def _is_chordlyric_with_bars(line: str) -> bool:
    """v2 §5: a line with ``|`` and ``[chords]`` but no note tokens is a chord-lyric line."""
    if not re.search(r"\[[^\]]*\]", line):
        return False
    raws = [t["v"] for t in tokenize_melody(line) if t["t"] == "raw"]
    if not raws:
        return False
    return not any(is_note_token(v) for v in raws)


def is_note_token(v: str) -> bool:
    return bool(NOTE_RE.match(v) or STACK_RE.match(v) or EXT_RE.match(v) or SLASH_RE.match(v) or X_RE.match(v))


def _h_melody(ctx: _Ctx, info: dict[str, Any]) -> bool:
    line = info["line"]
    if "|" not in line or _is_chordlyric_with_bars(line):
        return False
    sec = ctx.ensure_section(info["ln"])
    ml = parse_melody_line(line, info["ln"], ctx.song, ctx.state, ctx.warn, False, info["col0"])
    ml["voices"] = {}
    st = ctx.state
    if st["uncertain"]:
        ml["uncertain"], st["uncertain"] = st["uncertain"], False
    com = info["com"]
    if com and com["uncertain"]:
        ml["uncertain"] = com["text"] or "?"
    if info["locked"]:
        ml["locked"] = True
    lm_list = info["lockedMeasures"]
    if lm_list:
        ml["lockedMeasures"] = lm_list
        for k in lm_list:
            if 0 < k <= len(ml["measures"]):
                ml["measures"][k - 1]["locked"] = True
    if ml.get("uncertain"):
        for mm in ml["measures"]:
            mm["uncertain"] = ml["uncertain"]
    _attach_meta(ml, info)
    sec["lines"].append(ml)
    ctx.last_melody = ctx.last_line = ml
    return True


def _h_chordlyric(ctx: _Ctx, info: dict[str, Any]) -> bool:
    line = info["line"]
    if not re.search(r"\[[^\]]*\]", line):
        return False
    sec = ctx.ensure_section(info["ln"])
    cl: dict[str, Any] = {"type": "chordlyric", "segments": parse_chord_lyric_line(line, info["col0"]), "src": info["ln"]}
    if "|" in line:
        cl["bars"] = True
    com = info["com"]
    if com and com["uncertain"]:
        cl["uncertain"] = com["text"] or "?"
    if info["locked"]:
        cl["locked"] = True
    if ctx.state["uncertain"]:
        cl["uncertain"], ctx.state["uncertain"] = ctx.state["uncertain"], False
    _attach_meta(cl, info)
    sec["lines"].append(cl)
    ctx.last_melody = None
    ctx.last_line = cl
    return True


def _h_text(ctx: _Ctx, info: dict[str, Any]) -> bool:
    t = {"type": "text", "text": info["line"], "src": info["ln"]}
    _attach_meta(t, info)
    ctx.ensure_section(info["ln"])["lines"].append(t)
    ctx.last_melody = ctx.last_line = None
    return True


_HANDLERS = (_h_section, _h_ref, _h_lyrics, _h_voice_lyrics, _h_translation, _h_sub_melody, _h_tab, _h_raw,
             _h_override, _h_header, _h_melody, _h_chordlyric, _h_text)


def _post_meta(song: Song, ctx: _Ctx) -> None:
    meta = song["meta"]
    song["key"] = T.parse_key(meta.get("key") or "C")
    song["time"] = parse_time(meta.get("time"))
    meta["tempo"] = _parse_int(meta["tempo"]) if meta.get("tempo") else None
    meta["capo"] = (_parse_int(meta["capo"]) or 0) if meta.get("capo") else 0
    if meta.get("mst"):
        ver = _parse_int(meta["mst"])
        song["format"] = ver or 1
        if ver is None or ver > 2:
            ctx.warn(0, f"未知的格式版本 mst: {meta['mst']}（以 v2 規則解析）")
    for k in ("views", "tags"):
        if isinstance(meta.get(k), str):
            meta[k] = [x.strip() for x in meta[k].split(",") if x.strip()]
    if isinstance(meta.get("tuning"), str):
        meta["tuning"] = meta["tuning"].split()
    if isinstance(meta.get("swing"), str):
        try:
            meta["swing"] = float(meta["swing"])
        except ValueError:
            ctx.warn(0, f"swing 值無法解析：{meta['swing']}")
            meta["swing"] = None
    if isinstance(meta.get("transpose-display"), str):
        meta["transpose-display"] = _parse_int(meta["transpose-display"]) or 0


# ---------------------------------------------------------------- melody lines

def classify_direction(text: str) -> dict[str, Any]:
    """Extra fields for a ``<...>`` direction (v2: dynamics, tempo, breath, structure)."""
    tm = TEMPO_DIR_RE.match(text)
    if tm:
        return {"kind": "tempo", "bpm": int(tm.group(1))}
    if text in DYNAMICS:
        return {"kind": "dynamic"}
    if text == "breath":
        return {"kind": "breath"}
    if text in STRUCTURE_DIRS:
        return {"kind": "structure"}
    return {"kind": "text"}


class _LineParser:
    """Builds one melody line (main melody, v2..v9, rh/lh/bass)."""

    def __init__(self, text: str, ln: int, song: Song, state: dict[str, Any], warn: Warn, is_sub: bool, col0: int) -> None:
        self.text, self.ln, self.song, self.state, self.warn, self.col0 = text, ln, song, state, warn, col0
        self.line: dict[str, Any] = {"type": "melody", "measures": [], "lyrics": [], "src": ln, "text": text,
                                     "col0": col0, "end": col0 + len(text)}
        if is_sub:
            self.line["sub"] = True
        self.cur = self.new_measure()
        self.pending_chords: list[dict[str, Any]] = []
        self.pending_grace: list[dict[str, Any]] = []
        self.in_grace = False
        self.tick: float = 0
        self.last_note: dict[str, Any] | None = None
        self.tuplet: dict[str, Any] | None = None
        self.tuplet_id = 0
        self.bar_tok: dict[str, Any] | None = None
        self.slur_open_a: int | None = None

    def new_measure(self) -> dict[str, Any]:
        mm = {"notes": [], "chords": [], "directions": [], "volta": None, "barStart": None, "barEnd": None,
              "ticks": 0, "time": self.state["curTime"]}
        if self.state.get("pendingTimeChange") and not self.line.get("sub"):
            mm["timeChange"] = mm["sectionTime"] = True  # first measure after a section @time= switch
            self.state["pendingTimeChange"] = False
        return mm

    @staticmethod
    def has_content(mm: dict[str, Any]) -> bool:
        return bool(mm["notes"] or mm["chords"] or mm["directions"] or mm["volta"] or mm.get("marks"))

    def chord_event(self, c: dict[str, Any], tick: float, at_end: bool = False) -> dict[str, Any]:
        name, opt = chord_ref(c["v"])
        ev: dict[str, Any] = {"name": name, "tick": num(tick), "parsed": T.parse_chord(name),
                              "src": {"ln": self.ln, "a": c["a"], "b": c["b"]}}
        if at_end:
            ev["atEnd"] = True
        if opt:
            ev["optional"] = True
        return ev

    def flush_chords(self, t: float, note_ticks: float | None) -> None:
        n = len(self.pending_chords)
        for i, c in enumerate(self.pending_chords):
            off = jsround(i * (note_ticks or Q) / n) if n > 1 else 0
            self.cur["chords"].append(self.chord_event(c, t + off))
        self.pending_chords = []

    def close_measure(self, bar_end: str | None) -> None:
        cur = self.cur
        for c in self.pending_chords:
            cur["chords"].append(self.chord_event(c, self.tick, True))
        self.pending_chords = []
        ms = self.line["measures"]
        a = cur.pop("srcA", None)
        if a is None:
            a = ms[-1]["src"]["b"] if ms else self.col0
        bt = self.bar_tok
        cur["src"] = {"ln": self.ln, "a": a, "b": bt["a"] if bt else self.col0 + len(self.text), "barB": bt["b"] if bt else None}
        cur["barEnd"] = bar_end
        cur["ticks"] = num(self.tick)
        ms.append(cur)
        self.cur = self.new_measure()
        self.tick = 0
        self.last_note = None

    def add_note(self, n: dict[str, Any], tk: dict[str, Any] | None) -> None:
        st = self.state
        if getattr(self, "pending_beam", None):
            n["beam"] = self.pending_beam
            self.pending_beam = None
        if tk:
            n["src"] = {"ln": self.ln, "a": tk["a"], "b": tk["b"]}
        n["tick"] = num(self.tick)
        st["noteId"] += 1
        n["id"] = st["noteId"]
        n["ticks"] = num(n["head"] + (n.get("ext") or 0) * Q)
        n["ottava"] = st.get("ottava") or 0
        if self.tuplet:
            n["tuplet"] = dict(self.tuplet)
            n["head"] = num(n["head"] * self.tuplet["den"] / self.tuplet["num"])
            n["ticks"] = n["head"]
        if self.pending_grace:
            n["grace"], self.pending_grace = self.pending_grace, []
        kind = n["kind"]
        if kind in ("note", "slash"):
            if kind == "note":
                n["tiedFrom"] = bool(st["tiePending"])
            st["tiePending"] = False
            if st["inSlur"]:
                if st["slurFirst"]:
                    n["slurStart"] = True
                    st["slurFirst"] = False
                    if self.slur_open_a is not None:
                        n["slurSrcA"] = self.slur_open_a
                    else:
                        n["slurOpenPrev"] = True  # the `(` ends the previous line (kept there by the serializer)
                else:
                    n["slurCont"] = True
            if kind == "note":
                st["lastPitchNote"] = n
        else:
            st["tiePending"] = False
        # a bar-initial `-` only continues the previous note when nothing (rest / slash / x) came after it
        st["extendable"] = kind == "note"
        self.flush_chords(self.tick, n["ticks"])
        self.cur["notes"].append(n)
        self.tick = num(self.tick + n["ticks"])
        self.last_note = n
        if n.get("tie"):
            st["tiePending"] = True
        self.song["notesCount"] += 1

    # -- token handlers
    def on_bar(self, tk: dict[str, Any]) -> None:
        cur = self.cur
        if (not self.has_content(cur) and self.tick == 0 and not cur["barStart"]
                and (not self.line["measures"] or not self.pending_chords)):
            cur["barStart"] = tk["v"]
            cur["srcA"] = tk["b"]
            return
        self.bar_tok = tk
        self.close_measure(tk["v"])
        self.bar_tok = None
        self.cur["srcA"] = tk["b"]
        if tk["v"] in ("|:", ":|:"):
            self.cur["barStart"] = "|:"
            self.cur["barStartShared"] = True

    def on_dir(self, tk: dict[str, Any], nxt: dict[str, Any] | None) -> None:
        v, st, cur = tk["v"], self.state, self.cur
        src = {"ln": self.ln, "a": tk["a"], "b": tk["b"]}
        if VOLTA_RE.match(v) or re.match(r"^\d\.\d\.$", v):
            cur["volta"], cur["voltaSrc"] = v, src
            return
        ov = OTTAVA_RE.match(v)
        if ov or re.match(r"^loco$", v, re.I):
            st["ottava"] = 0 if (not ov or ov.group(2)) else (1 if ov.group(1).lower() == "a" else -1)
            cur.setdefault("marks", []).append({"kind": "ottava", "text": v, "tick": num(self.tick), "src": src})
            return
        tm = TIMESIG_RE.match(v)
        if tm:
            if bad_time(v):
                self.warn(self.ln, _BAD_TIME_MSG.format(v))
            st["curTime"] = parse_time(v)
            cur["time"], cur["timeChange"] = st["curTime"], True
            cur.setdefault("marks", []).append({"kind": "time", "text": v, "tick": num(self.tick), "src": src})
            return
        d = {"text": v, "tick": num(self.tick), "atEnd": nxt is None or nxt["t"] == "bar", "src": src}
        d.update(classify_direction(v))
        cur["directions"].append(d)

    def on_ext(self, tk: dict[str, Any], tilde: bool) -> None:
        st = self.state
        last = self.last_note
        if not last:
            base = st.get("lastPitchNote") if st.get("extendable") else None
            if base:
                n: dict[str, Any] = {"kind": "note", "degree": base["degree"], "acc": base["acc"], "oct": base["oct"],
                                     "head": Q, "ext": 0, "dots": "", "underscores": 0, "tie": tilde, "isExt": True}
                if base.get("stacked"):
                    n["stacked"] = [dict(p) for p in base["stacked"]]
                if not base.get("tie"):
                    base["tie"] = True
                    base["tieImplied"] = True
                st["tiePending"] = True
            else:
                n = {"kind": "rest", "degree": 0, "acc": "", "oct": 0, "head": Q, "ext": 0, "dots": "", "underscores": 0,
                     "tie": False, "isExt": True}
            self.add_note(n, tk)
            return
        self.flush_chords(self.tick, Q)
        if getattr(self, "pending_beam", None):
            last["beam"] = self.pending_beam
            self.pending_beam = None
        last["ext"] = (last.get("ext") or 0) + 1
        last["ticks"] = num(last["ticks"] + Q)
        last.setdefault("extTicks", []).append(num(self.tick))
        last.setdefault("extSrc", []).append({"a": tk["a"], "b": tk["b"]})
        if last.get("src"):
            last["src"]["bExt"] = tk["b"]
        self.tick = num(self.tick + Q)
        if tilde:
            last["tie"] = True
            last["tieOnExt"] = True
            st["tiePending"] = True

    def on_raw(self, tk: dict[str, Any]) -> None:
        v = tk["v"]
        self.pending_beam = None
        # manual beaming: trailing `=` joins this note's beam to the next note, `;` breaks it after this note
        if len(v) > 1 and v[-1] in "=;":
            self.pending_beam = "join" if v[-1] == "=" else "break"
            v = v[:-1]
            tk = dict(tk, v=v)
        if self.in_grace:
            self.on_grace_note(tk)
            return
        m = EXT_RE.match(v)
        if m:
            self.on_ext(tk, bool(m.group(1)))
            return
        n = note_from_token(v)
        if n is not None:
            self.add_note(n, tk)
            return
        m = SLASH_RE.match(v)
        if m:
            self.add_note({"kind": "slash", "head": head_ticks(m.group(1), m.group(2)), "dots": m.group(2),
                           "underscores": len(m.group(1)), "ext": 0, "tie": bool(m.group(3))}, tk)
            return
        m = X_RE.match(v)
        if m:
            self.add_note({"kind": "x", "head": head_ticks(m.group(1), m.group(2)), "dots": m.group(2),
                           "underscores": len(m.group(1)), "ext": 0}, tk)
            return
        self.warn(self.ln, "看不懂的記號：" + v)
        self.line.setdefault("badTokens", []).append({"v": v, "a": tk["a"], "b": tk["b"]})

    def on_grace_note(self, tk: dict[str, Any]) -> None:
        n = note_from_token(tk["v"])
        if n is None or n["kind"] != "note":
            self.warn(self.ln, "裝飾音群內看不懂的記號：" + tk["v"])
            return
        g: dict[str, Any] = {"degree": n["degree"], "acc": n["acc"], "oct": n["oct"], "underscores": n["underscores"],
                             "src": {"ln": self.ln, "a": tk["a"], "b": tk["b"]}}
        if n.get("stacked"):
            g["stacked"] = n["stacked"]
        if n.get("dots"):
            g["dots"] = n["dots"]
        if n.get("artic"):
            g["artic"] = n["artic"]
        self.pending_grace.append(g)

    def run(self) -> dict[str, Any]:
        toks = tokenize_melody(self.text, self.col0)
        st = self.state
        for i, tk in enumerate(toks):
            t = tk["t"]
            if t == "bar":
                self.on_bar(tk)
            elif t == "chord":
                self.pending_chords.append(tk)
            elif t == "dir":
                self.on_dir(tk, toks[i + 1] if i + 1 < len(toks) else None)
            elif t == "(":
                st["inSlur"], st["slurFirst"] = True, True
                self.slur_open_a = tk["a"]
            elif t == ")":
                st["inSlur"] = st["slurFirst"] = False
                last = st.get("lastPitchNote")
                if last:
                    last["slurEnd"] = True
                    if (last.get("src") or {}).get("ln") == self.ln:
                        last["slurEndA"] = tk["a"]  # where `)` was written (`3 ) - -` vs `3 - - )`)
            elif t == "{":
                den = tk["den"] or (2 if tk["num"] == 3 else (4 if tk["num"] in (5, 6, 7) else 2))
                self.tuplet_id += 1
                self.tuplet = {"num": tk["num"], "den": den, "id": self.tuplet_id}
                if tk["den"]:
                    self.tuplet["explicit"] = True
            elif t == "{g":
                self.in_grace = True
            elif t == "}":
                if self.in_grace:
                    self.in_grace = False
                else:
                    self.tuplet = None
            elif t == "err":
                self.warn(self.ln, "無法解析：" + tk["v"])
            else:
                self.on_raw(tk)
        if self.pending_grace:
            self.warn(self.ln, "裝飾音群後面沒有音符")
            self.line["danglingGrace"] = self.pending_grace
        dangling_slur = st["inSlur"] and st["slurFirst"] and self.slur_open_a is not None
        if self.has_content(self.cur) or self.pending_chords:
            self.close_measure(None)
        if dangling_slur and self.line["measures"]:
            # `(` at the end of the line: the slur starts on the next line's first note
            self.line["measures"][-1]["slurOpen"] = {"a": self.slur_open_a}
        self.implicit_slashes()
        return self.line

    def implicit_slashes(self) -> None:
        for mm in self.line["measures"]:
            if mm["notes"] or not mm["chords"]:
                continue
            mt = measure_ticks(mm.get("time") or self.song.get("time") or {"num": 4, "den": 4})
            nch = len(mm["chords"])
            for i, c in enumerate(mm["chords"]):
                c["tick"] = jsround(i * mt / nch)
                c["atEnd"] = False
            for b in range(int(math.ceil(mt / Q))):
                self.state["noteId"] += 1
                mm["notes"].append({"kind": "slash", "head": Q, "ext": 0, "dots": "", "underscores": 0, "tick": b * Q,
                                    "ticks": Q, "id": self.state["noteId"], "implicit": True})
            mm["ticks"] = mt
            mm["implicit"] = True


def note_from_token(v: str) -> dict[str, Any] | None:
    """Parse a note / rest / stacked-note token (``#4'_.!~``, ``1+3+5_``) or return None."""
    m = NOTE_RE.match(v)
    if m:
        deg = int(m.group(2))
        o = m.group(3)
        n: dict[str, Any] = {"kind": "rest" if deg == 0 else "note", "degree": deg, "acc": m.group(1) or "",
                             "oct": (len(o) if o[0] == "'" else -len(o)) if o else 0,
                             "head": head_ticks(m.group(4), m.group(5)), "dots": m.group(5),
                             "underscores": len(m.group(4)), "ext": 0, "tie": bool(m.group(7))}
        if deg == 0 and n["tie"]:
            n["tie"] = False
        if m.group(6):
            n["artic"] = [ARTIC[c] for c in m.group(6)]
        return n
    m = STACK_RE.match(v)
    if m:
        pitches = [_pitch(p) for p in m.group(1).split("+")]
        first = pitches[0]
        n = {"kind": "note", "degree": first["degree"], "acc": first["acc"], "oct": first["oct"],
             "head": head_ticks(m.group(2), m.group(3)), "dots": m.group(3), "underscores": len(m.group(2)), "ext": 0,
             "tie": bool(m.group(5)), "stacked": pitches[1:]}
        if m.group(4):
            n["artic"] = [ARTIC[c] for c in m.group(4)]
        return n
    return None


def _pitch(p: str) -> dict[str, Any]:
    m = PITCH_RE.match(p)
    assert m is not None
    o = m.group(3)
    return {"degree": int(m.group(2)), "acc": m.group(1) or "", "oct": (len(o) if o[0] == "'" else -len(o)) if o else 0}


def parse_melody_line(text: str, ln: int, song: Song, state: dict[str, Any], warn: Warn, is_sub: bool = False,
                      col0: int = 0) -> dict[str, Any]:
    return _LineParser(text, ln, song, state, warn, is_sub, col0).run()


# ---------------------------------------------------------------- tab lines

def _new_tab_measure() -> dict[str, Any]:
    return {"notes": [], "chords": [], "barStart": None, "barEnd": None, "ticks": 0}


def parse_tab_line(text: str, ln: int, warn: Warn, col0: int = 0) -> dict[str, Any]:
    """``tab: | 6:3_ 4:0_ 6:3+1:3 - |`` -> TabLine {type:'tab', measures:[{notes, chords, ...}]}."""
    line: dict[str, Any] = {"type": "tab", "src": ln, "text": text, "col0": col0, "measures": []}
    st: dict[str, Any] = {"cur": _new_tab_measure(), "tick": 0, "last": None}

    def close(bar: dict[str, Any] | None) -> None:
        cur = st["cur"]
        cur["barEnd"] = bar["v"] if bar else None
        cur["ticks"] = num(st["tick"])
        line["measures"].append(cur)
        st.update(cur=_new_tab_measure(), tick=0, last=None)

    for tk in tokenize_melody(text, col0):
        t, v, cur = tk["t"], tk.get("v", ""), st["cur"]
        src = {"ln": ln, "a": tk["a"], "b": tk["b"]}
        if t == "bar":
            if not cur["notes"] and not cur["chords"] and st["tick"] == 0 and not cur["barStart"]:
                cur["barStart"] = v
            else:
                close(tk)
                if v in ("|:", ":|:"):
                    st["cur"]["barStart"] = "|:"
                    st["cur"]["barStartShared"] = True
            continue
        if t == "chord":
            name, _opt = chord_ref(v)
            cur["chords"].append({"name": name, "tick": num(st["tick"]), "parsed": T.parse_chord(name), "src": src})
            continue
        if t != "raw":
            warn(ln, f"tab: 看不懂的記號：{v or t}")
            continue
        m = EXT_RE.match(v)
        if m:
            last = st["last"]
            if last:
                last["ext"] += 1
                last["ticks"] = num(last["ticks"] + Q)
                last.setdefault("extSrc", []).append({"a": tk["a"], "b": tk["b"]})
                if m.group(1):
                    last["tie"] = True
                    last["tieOnExt"] = True
                st["tick"] = num(st["tick"] + Q)
            else:
                warn(ln, "tab: 小節開頭的 - 沒有可延長的音")
            continue
        n = _tab_note(v)
        if n is None:
            warn(ln, f"tab: 看不懂的記號：{v}")
            continue
        n["tick"], n["src"] = num(st["tick"]), src
        cur["notes"].append(n)
        st["tick"] = num(st["tick"] + n["ticks"])
        st["last"] = n
    if st["cur"]["notes"] or st["cur"]["chords"]:
        close(None)
    return line


def _tab_note(v: str) -> dict[str, Any] | None:
    m = TAB_RE.match(v)
    if m:
        strings: list[dict[str, Any]] = []
        for part in m.group(1).split("+"):
            a, b = part.split(":")
            if a.lower() == "x":
                strings.append({"string": int(b), "mute": True})
            else:
                strings.append({"string": int(a), "fret": int(b)})
        head = head_ticks(m.group(2), m.group(3))
        n: dict[str, Any] = {"kind": "tab", "strings": strings, "head": head, "ticks": head, "underscores": len(m.group(2)),
                             "dots": m.group(3), "ext": 0, "tie": bool(m.group(5))}
        if m.group(4):
            n["tech"] = m.group(4)
        return n
    m = TAB_REST_RE.match(v)
    if m:
        head = head_ticks(m.group(1), m.group(2))
        return {"kind": "rest", "symbol": v[0], "strings": [], "head": head, "ticks": head, "underscores": len(m.group(1)),
                "dots": m.group(2), "ext": 0, "tie": False}
    return None


# ---------------------------------------------------------------- finalize

def finalize(song: Song, warn: Warn) -> None:
    idx = 0
    mlines = [ln for sec in song["sections"] for ln in sec["lines"] if ln["type"] == "melody" and not ln.get("standalone")]
    all_ms = [mm for ln in mlines for mm in ln["measures"]]
    # only the song's first (pickup) and last measure may be short (spec §4.2); an overfull measure is always wrong
    edges = {id(all_ms[0]), id(all_ms[-1])} if all_ms else set()
    for line in mlines:
        line["index"] = idx
        idx += 1
        for mi, mm in enumerate(line["measures"]):
            tsig = mm.get("time") or song["time"]
            mt = measure_ticks(tsig)
            if mm["ticks"] == mt or not mm["notes"]:
                continue
            if mm["ticks"] > mt:
                warn(line["src"], f"這行第 {mi + 1} 小節有 {fmt_beats(mm['ticks'])} 拍，超過拍號 {tsig['num']}/{tsig['den']}",
                     {"mi": mi})
            elif id(mm) not in edges:
                warn(line["src"], f"這行第 {mi + 1} 小節只有 {fmt_beats(mm['ticks'])} 拍（拍號 {tsig['num']}/{tsig['den']}）",
                     {"mi": mi})
            if id(mm) in edges:
                mm["irregular"] = True
        assign_lyrics(line, warn)
        for v in line.get("voices", {}).values():
            assign_lyrics(v, warn)
    extend_voltas(all_ms)
    song["measureTicks"] = measure_ticks(song["time"])


_REPEAT_ENDS = (":|", ":|:")
_HARD_ENDS = ("||", "|]")


def extend_voltas(ms: list) -> None:
    """An ending bracket written once (``<1.>`` on its first measure) covers every measure up to its ``:|``.

    The filled-in measures get ``volta`` + ``voltaAuto`` (the serializer does not write them back). A measure whose
    previous measure carries the same, still-open ending gets ``voltaCont`` (one bracket: no new hook or number), so
    a last ending written ``<2.>`` on two measures draws as one bracket."""
    for i, m in enumerate(ms):
        if not m.get("volta") or m.get("voltaAuto") or m.get("barEnd") in _REPEAT_ENDS + _HARD_ENDS:
            continue
        for j in range(i + 1, len(ms)):
            n = ms[j]
            if n.get("volta") or n.get("barStart") == "|:":
                break
            if n.get("barEnd") in _REPEAT_ENDS:
                for k in range(i + 1, j + 1):
                    ms[k]["volta"], ms[k]["voltaAuto"] = m["volta"], True
                break
            if n.get("barEnd") in _HARD_ENDS:
                break
    for i in range(1, len(ms)):
        a, b = ms[i - 1], ms[i]
        if b.get("volta") and a.get("volta") == b["volta"] and a.get("barEnd") not in _REPEAT_ENDS + _HARD_ENDS:
            b["voltaCont"] = True


def fmt_beats(ticks: float) -> str:
    b = ticks / Q
    if float(b).is_integer():
        return str(int(b))
    return f"{b:.2f}".rstrip("0")


def assign_lyrics(line: dict[str, Any], warn: Warn) -> None:
    for vi, verse in enumerate(line["lyrics"]):
        k, syl = 0, verse["syl"]
        for mm in line["measures"]:
            for n in mm["notes"]:
                if n["kind"] != "note":
                    continue
                if n.get("tiedFrom") or n.get("slurCont"):
                    if not (k < len(syl) and syl[k].get("force")):
                        continue
                lyr = n.setdefault("lyric", [])
                if k >= len(syl):
                    continue
                s = syl[k]
                k += 1
                while len(lyr) <= vi:
                    lyr.append(None)
                src = {"ln": verse["src"], "a": s["a"], "b": s["b"]}
                if s.get("ext"):
                    lyr[vi] = {"text": "", "ext": True, "src": src}
                elif s.get("empty"):
                    lyr[vi] = {"text": "", "empty": True, "src": src}
                else:
                    lyr[vi] = {"text": s["text"], "src": src}
        if k < len(syl):
            extra = syl[k:]
            warn(verse["src"], f"歌詞比音符多 {len(syl) - k} 個字：「{''.join(s['text'] for s in extra)}」")
            verse["extra"] = extra
        verse["used"] = k


def _clean_numbers(obj: Any) -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            if isinstance(v, float) and v.is_integer() and k != "swing":
                obj[k] = int(v)
            else:
                _clean_numbers(v)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            if isinstance(v, float) and v.is_integer():
                obj[i] = int(v)
            else:
                _clean_numbers(v)


# ---------------------------------------------------------------- text-level transforms

_KEY_LINE = re.compile(r"^(\s*key\s*:\s*)(\S+)", re.M)
SECTION_LINE_RE = re.compile(r"^\s*\[[^\[\]|]+\]\s*$")
_SEC_KEY_RE = re.compile(r"(@key=)([^\s\]]+)")


def is_section_header(line: str) -> bool:
    """``[Chorus x2 @key=E]`` alone on a line (a trailing ``# comment`` is ignored)."""
    return bool(SECTION_LINE_RE.match(split_comment(line)["body"]))


_CAPO_LINE = re.compile(r"^\s*capo\s*:\s*(\d+)\s*$", re.M)
_CAPO_MODE_LINE = re.compile(r"^\s*capo-mode\s*:\s*(\S*)\s*(?:\n|$)", re.M)


def migrate_capo_text(text: str) -> tuple[str, bool]:
    """Old ``capo-mode: shape`` → the one capo rule (the chords on the score are what you press; you hear key + capo).

    A shape file wrote ``key:`` / chords in the sounding key and showed them ``capo`` lower; the same music is now
    written in the shape key (text transposed down by the capo), so it still sounds the same. Any ``capo-mode`` line
    is dropped (the header is no longer read). Returns (text, changed)."""
    mm = _CAPO_MODE_LINE.search(text or "")
    if not mm:
        return text, False
    out = _CAPO_MODE_LINE.sub("", text)
    cm = _CAPO_LINE.search(out)
    n = int(cm.group(1)) if cm else 0
    if mm.group(1).strip().lower() != "raise" and n:
        out = transpose_text(out, -n)
    return out, True


def transpose_text(text: str, semis: int) -> str:
    """Transpose the MST text itself (``key:`` line, section ``@key=`` and every ``[chord]``)."""
    km = _KEY_LINE.search(text)
    key = T.parse_key(km.group(2) if km else "C")
    target = T.transpose_key(key, semis)
    out = text
    if km:
        out = _KEY_LINE.sub(lambda m: m.group(1) + target["name"], out, count=1)
    else:
        out = "key: " + target["name"] + "\n" + out

    def rep(m: re.Match[str]) -> str:
        inner = m.group(1)
        opt = re.match(r"^\s*\((.+)\)\s*$", inner)
        core = opt.group(1) if opt else inner
        c = T.parse_chord(core)
        if c.get("nc") or c.get("unparsed") or not c.get("root"):
            return m.group(0)
        new = T.chord_to_string(T.transpose_chord(c, semis, target, key))
        return "[(" + new + ")]" if opt else "[" + new + "]"

    def sec_key(m: re.Match[str]) -> str:
        return m.group(1) + T.transpose_key(T.parse_key(m.group(2)), semis)["name"]

    lines = out.split("\n")
    for i, ln in enumerate(lines):
        if is_section_header(ln):
            lines[i] = _SEC_KEY_RE.sub(sec_key, ln, count=1)
        else:
            lines[i] = re.sub(r"\[([^\]\n]*)\]", rep, ln)
    return "\n".join(lines)
