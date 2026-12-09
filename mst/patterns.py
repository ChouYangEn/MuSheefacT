"""Strum / arpeggio patterns (port of reference patterns.js; pattern tables in data/patterns.json)."""
from __future__ import annotations

import math
from typing import Any

from . import datafiles
from .grammar import Q

Pattern = dict[str, Any]
TimeSig = dict[str, int]


def strums() -> list[dict[str, Any]]:
    return datafiles.get("patterns")["strums"]


def picks() -> list[dict[str, Any]]:
    return datafiles.get("patterns")["picks"]


def strum_by_id(pid: str) -> dict[str, Any] | None:
    return next((r for r in strums() if r["id"] == pid), None)


def pick_by_id(pid: str) -> dict[str, Any] | None:
    return next((p for p in picks() if p["id"] == pid), None)


def parse_pattern(s: str | None, time: TimeSig | None = None, spb_hint: int | None = None) -> Pattern:
    """Pattern string -> {tokens, spb, beats, slotTicks}. spb inferred from length and meter when not given."""
    tokens = [c for c in (s or "") if not c.isspace() and c != "|"]
    beats = time["num"] if time else 4
    spb = spb_hint
    if not spb:
        if time and time["den"] == 8:
            spb = 1 if len(tokens) == beats else max(1, _jsround(len(tokens) / beats))
        else:
            spb = max(1, _jsround(len(tokens) / beats))
    return {"tokens": tokens, "spb": spb, "beats": beats, "slotTicks": Q / spb}


def _jsround(x: float) -> int:
    return int(math.floor(x + 0.5))


def step_ticks(pattern: Pattern | None, time: TimeSig | None) -> float:
    """Ticks per pattern step: a quarter / spb (6/8: an eighth / spb)."""
    spb = (pattern or {}).get("spb") or 2
    return Q / spb * (0.5 if time and time["den"] == 8 else 1)


def slice_for_chord(pattern: Pattern | str, start_tick: float, len_ticks: float, time: TimeSig | None) -> list[dict[str, Any]]:
    """Arpeggio slice for one chord: grid steps inside [start, start+len) playing the FIRST N pattern steps."""
    pp = parse_pattern(pattern, time) if isinstance(pattern, str) else pattern
    toks = (pp or {}).get("tokens") or []
    if not toks or not len_ticks > 0:
        return []
    st = step_ticks(pp, time)
    end = start_tick + len_ticks
    out: list[dict[str, Any]] = []
    k = max(0, math.ceil((start_tick - 0.5) / st))
    while k * st < end - 0.5:
        out.append({"tick": _num(k * st), "tok": toks[len(out) % len(toks)], "i": len(out)})
        k += 1
    return out


def _num(x: float) -> int | float:
    return int(x) if float(x).is_integer() else x


def arp_bar_steps(pattern: Pattern | str, chord_ticks: list[float], bar_ticks: float, time: TimeSig | None) -> list[dict[str, Any]]:
    """All arpeggio steps of a bar; every chord change restarts the pattern at T. seg = slice index."""
    starts = sorted([0.0] + [t for t in (chord_ticks or []) if 0.5 < t < bar_ticks - 0.5])
    dedup: list[float] = []
    for t in starts:
        if not dedup or t - dedup[-1] > 0.5:
            dedup.append(t)
    out: list[dict[str, Any]] = []
    for si, s in enumerate(dedup):
        end = dedup[si + 1] if si + 1 < len(dedup) else bar_ticks
        for x in slice_for_chord(pattern, s, end - s, time):
            x["seg"] = si
            out.append(x)
    return out


def strum_bar_steps(pattern: Pattern | str, bar_ticks: float, time: TimeSig | None, pickup: bool = False,
                    full_ticks: float | None = None) -> list[dict[str, Any]]:
    """Strum steps of one bar (the pattern cycles per bar). A pickup bar (spec §8) plays the TAIL of
    the pattern: the steps of a full bar of ``full_ticks`` that fall in its last ``bar_ticks``."""
    pp = parse_pattern(pattern, time) if isinstance(pattern, str) else pattern
    toks = (pp or {}).get("tokens") or []
    if not toks or not bar_ticks > 0:
        return []
    st = step_ticks(pp, time)
    off = max(0.0, (full_ticks or bar_ticks) - bar_ticks) if pickup else 0.0
    out: list[dict[str, Any]] = []
    k = math.ceil((off - 0.5) / st) if off else 0
    while k * st - off < bar_ticks - 0.5:
        out.append({"tick": _num(k * st - off), "tok": toks[k % len(toks)], "i": k})
        k += 1
    return out


def fits(p: dict[str, Any], time: TimeSig) -> bool:
    """Meter-compatible pattern for a time signature."""
    m = p.get("meter")
    if time["den"] == 8:
        return m == "6/8"
    if time["num"] == 3:
        return m == "3/4"
    if time["num"] == 2:
        return m in ("4/4", "2/4")
    return m == "4/4"


def list_patterns(time: TimeSig | None = None, kind: str = "all") -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {}
    if kind in ("all", "strum"):
        out["strums"] = [p for p in strums() if not time or fits(p, time)]
    if kind in ("all", "arp", "pick"):
        out["picks"] = [p for p in picks() if not time or fits(p, time)]
    return out


def resolve_line_pattern(song: dict[str, Any], section: dict[str, Any], line: dict[str, Any] | None) -> tuple[str, str] | None:
    """(kind, pattern) in effect for a line: the nearest scope wins (line > section @attr > header, spec §7.4);
    within one scope ``arp`` beats ``strum``. Same order as static/js/app.js filePatternFor."""
    scopes = [line or {}, (section or {}).get("attrs") or {}, song.get("meta") or {}]
    for sc in scopes:
        for kind in ("arp", "strum"):
            if sc.get(kind):
                return kind, sc[kind]
    return None


def resolve_for_line(song: dict[str, Any], section: dict[str, Any], line: dict[str, Any] | None, kind: str) -> str | None:
    """Pattern string in effect (line override > section @attr > header), kind = 'strum' | 'arp'."""
    if line and line.get(kind):
        return line[kind]
    if section and (section.get("attrs") or {}).get(kind):
        return section["attrs"][kind]
    return (song.get("meta") or {}).get(kind) or None
