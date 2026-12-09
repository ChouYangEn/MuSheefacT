"""Playback timeline (port of practice.js buildTimeline): repeat expansion + tick schedule.

Shared by MIDI / WAV export. v2 additions: ``>> Section xN`` references are expanded,
section ``xN`` repeats are played when the section has no repeat barlines of its own,
D.C. / D.S. / Fine / To Coda / Coda / Segno directions are followed (one jump).
"""
from __future__ import annotations

from typing import Any

from . import patterns as PT
from . import theory as T
from .grammar import Q
from .parser import Song, measure_ticks


def _tx(song: Song, key: T.Key) -> Any:
    semis = T.key_distance(song["key"], key)
    if not semis:
        return lambda p: p
    return lambda p: T.transpose_chord(p, semis, key, song["key"]) if p and not p.get("nc") and not p.get("unparsed") else p


def _melody_measures(sec: dict[str, Any], si: int, song: Song, tx: Any) -> list[dict[str, Any]]:
    out = []
    for li, line in enumerate(sec["lines"]):
        if line["type"] == "melody" and not line.get("standalone"):
            for mi, m in enumerate(line["measures"]):
                tsig = m.get("time") or song["time"]
                out.append({"m": m, "line": line, "li": li, "mi": mi, "si": si, "time": tsig,
                            "ticks": m.get("ticks") or measure_ticks(tsig), "notes": m["notes"],
                            "chords": [{"tick": c["tick"], "parsed": tx(c["parsed"]), "name": c["name"]} for c in m["chords"] if not c.get("atEnd")],
                            "endChords": [{"tick": c["tick"], "parsed": tx(c["parsed"]), "name": c["name"]} for c in m["chords"] if c.get("atEnd")],
                            "barStart": m.get("barStart"), "barEnd": m.get("barEnd"), "volta": m.get("volta"),
                            "directions": m.get("directions") or []})
        elif line["type"] == "chordlyric":
            for gi, seg in enumerate(line["segments"]):
                if not seg.get("chord"):
                    continue
                tsig = song["time"]
                out.append({"seg": gi, "line": line, "li": li, "si": si, "time": tsig, "ticks": measure_ticks(tsig), "notes": [],
                            "chords": [{"tick": 0, "parsed": tx(T.parse_chord(seg["chord"])), "name": seg["chord"]}],
                            "endChords": [], "chordOnly": True, "directions": []})
    return out


def _has_repeat_bars(ms: list[dict[str, Any]]) -> bool:
    return any(m.get("barStart") == "|:" or m.get("barEnd") in (":|", ":|:") for m in ms)


def _passes(ms: list[dict[str, Any]], times: int) -> list[dict[str, Any]]:
    """``times`` plays of a section without repeat barlines; play r carries ``secPass`` so <1.>/<2.> endings work."""
    if times <= 1 or _has_repeat_bars(ms):
        return list(ms)
    return [dict(m, secPass=r + 1) for r in range(times) for m in ms]


def collect_measures(song: Song, tx: Any = None, tx_for: Any = None) -> list[dict[str, Any]]:
    """Measures in written order; ``>>`` refs and section xN repeats expanded.

    ``tx_for(si)`` (optional) gives the chord transform of section ``si`` (per-section capo raise).
    A ``>>`` copy keeps its source section ``si`` (key, tempo, strum of the replayed section) and
    records the referencing section in ``refSi``.
    """
    base_tx = tx or (lambda p: p)
    by_name: dict[str, list[dict[str, Any]]] = {}
    out: list[dict[str, Any]] = []
    for si, sec in enumerate(song["sections"]):
        ms = _melody_measures(sec, si, song, tx_for(si) if tx_for else base_tx)
        if sec.get("name"):
            by_name.setdefault(sec["name"], ms)
        out.extend(_passes(ms, max(1, int(sec.get("repeat") or 1)) if ms else 1))
        for line in sec["lines"]:
            if line["type"] == "ref" and line["section"] in by_name:
                src = by_name[line["section"]]
                reps = max(1, int(line.get("repeat") or 1))
                for r in range(reps):
                    extra = {"secPass": r + 1} if reps > 1 and not _has_repeat_bars(src) else {}
                    copies = [dict(m, refSi=si, ref=line["section"], **extra) for m in src]
                    if copies:
                        copies[0]["refStart"] = True
                    out.extend(copies)
    return out


def _dir_texts(m: dict[str, Any]) -> set[str]:
    return {d["text"] for d in m.get("directions") or []}


def expand_repeats(ms: list[dict[str, Any]], enabled: bool = True) -> list[dict[str, int]]:
    """Expand |: :| repeats with numbered endings <1.> <2.> <1.2.> <3.> … (+ one D.C./D.S. jump).

    A ``:|`` goes back to the last ``|:``, double bar, or section start (a ``>>`` copy starts a
    section). A repeat is played as many times as its highest ending number (at least twice). Measures of
    an ``[X x2]`` section without repeat barlines carry ``secPass`` (the play number), which picks
    their ending. Returns [{idx, pass}].
    """
    if not enabled:
        return [{"idx": i, "pass": 1} for i in range(len(ms))]
    order: list[dict[str, int]] = []
    i, rep_start, rep_end, pss, guard = 0, 0, -1, 1, 0
    jumped = False
    done: set[int] = set()  # a :| whose passes are all played

    def volta_nums(v: str | None) -> list[int]:
        return [int(x) for x in (v or "").split(".") if x.isdigit()]

    def total_passes(end: int) -> int:
        nums = [n for k in range(rep_start, end + 1) for n in volta_nums(ms[k].get("volta"))]
        k = end + 1
        while k < len(ms) and ms[k].get("volta"):
            nums += volta_nums(ms[k]["volta"])
            k += 1
        return max([2] + nums)

    while i < len(ms) and guard < 5000:
        guard += 1
        m = ms[i]
        if pss > 1 and rep_end >= 0 and i > rep_end and not m.get("volta"):
            pss, rep_end = 1, -1  # past the last ending
        fresh = (pss == 1 or i > rep_end) and not jumped  # not on the way back through a repeat
        sec_start = i == 0 or m.get("refStart") or ms[i - 1].get("si") != m.get("si")
        if fresh and (sec_start or m.get("barStart") == "|:"):
            rep_start, pss, rep_end = i, 1, -1
        p = m.get("secPass") or (pss if not jumped else 2)
        if m.get("volta") and p not in volta_nums(m["volta"]):
            i += 1
            continue
        order.append({"idx": i, "pass": m.get("secPass") or pss})
        dirs = _dir_texts(m)
        if jumped and "Fine" in dirs:
            break
        if jumped and "To Coda" in dirs:
            coda = next((k for k in range(i + 1, len(ms)) if "Coda" in _dir_texts(ms[k])), None)
            if coda is not None:
                i = coda
                continue
        if not jumped and m.get("barEnd") in (":|", ":|:"):
            if i not in done and pss < total_passes(i):
                pss, rep_end, i = pss + 1, i, rep_start
                continue
            done.add(i)
            if not (i + 1 < len(ms) and ms[i + 1].get("volta")):
                pss, rep_end = 1, -1
            if m.get("barEnd") == ":|:":
                rep_start = i + 1
        elif not jumped and m.get("barEnd") in ("||", "|]") and (pss == 1 or i > rep_end):
            rep_start = i + 1  # a later :| without |: repeats from here
        if not jumped and dirs & {"D.C.", "D.C. al Fine", "D.C. al Coda", "D.S.", "D.S. al Fine", "D.S. al Coda"}:
            jumped = True
            if any(d.startswith("D.S.") for d in dirs):
                i = next((k for k in range(len(ms)) if "Segno" in _dir_texts(ms[k])), 0)
            else:
                i = 0
            continue
        i += 1
    return order


def midi_of(n: dict[str, Any], key: T.Key) -> int | None:
    if n["kind"] != "note":
        return None
    # notes under <8va>/<8vb> are written at sounding pitch (spec §4.3): no octave shift here
    return T.degree_to_pitch(key, n["degree"], n.get("acc", ""), n.get("oct", 0))["midi"]


def stacked_midis(n: dict[str, Any], key: T.Key) -> list[int]:
    return [T.degree_to_pitch(key, p["degree"], p.get("acc", ""), p.get("oct", 0))["midi"] for p in n.get("stacked") or []]


def build_timeline(song: Song, key: str | None = None, repeats: bool = True, strum: str | None = None,
                   arp: str | None = None) -> dict[str, Any]:
    """Timeline: played measures with absolute ticks, melody notes, chord events, beats, pattern slots.

    Per section: melody degrees follow the section ``@key`` (moved with the playback key),
    ``capo-mode: raise`` adds the capo (section ``@capo`` or header) to every pitch, and
    ``swing`` (section ``@swing`` or header) delays off-beat eighths.
    """
    k = T.parse_key(key) if key else song["key"]
    semis = T.key_distance(song["key"], k)
    keys: dict[int, T.Key] = {}
    for si, sec in enumerate(song["sections"]):
        raw = (sec.get("attrs") or {}).get("key")
        keys[si] = T.transpose_key(T.parse_key(str(raw)), semis) if raw else k

    def tx_for(si: int) -> Any:
        r = capo_raise(song, si)
        if not r:
            return _tx(song, k)
        to_key = T.transpose_key(k, r)
        return lambda p: (T.transpose_chord(p, semis + r, to_key, song["key"])
                          if p and not p.get("nc") and not p.get("unparsed") else p)

    ms = collect_measures(song, tx_for=tx_for)
    order = expand_repeats(ms, repeats)
    played: list[dict[str, Any]] = []
    sections: list[dict[str, Any]] = []
    tick, carry = 0, None
    last_note: dict[str, Any] | None = None
    for pi, o in enumerate(order):
        m = ms[o["idx"]]
        pm = _played_measure(m, o, tick, carry, keys[m["si"]], song, strum, arp)
        carry = pm.pop("_carry")
        for ev in pm["notes"]:
            if ev.get("tiedFrom") and last_note and last_note["midi"] == ev["midi"]:
                last_note["dur"] += ev["dur"]
                ev["merged"] = True
            else:
                last_note = ev
        pm["notes"] = [e for e in pm["notes"] if not e.pop("merged", False)]
        for e in pm["notes"]:
            e.pop("tiedFrom", None)
        played.append(pm)
        sec = song["sections"][m["si"]]
        # a >> copy starts a run, but not when its own :| goes back to it (same as a written section)
        ref_run = m.get("refStart") and (pi == 0 or order[pi - 1]["idx"] < o["idx"])
        if not sections or sections[-1]["si"] != m["si"] or ref_run:
            sections.append({"si": m["si"], "name": sec.get("name") or f"段落 {m['si'] + 1}", "from": pi, "to": pi,
                             "startTick": tick, "pass": o["pass"]})
            if m.get("refSi") is not None:
                sections[-1]["refSi"] = m["refSi"]
            pm["secStart"] = True  # first played measure of a section run (section @tempo applies here)
        else:
            sections[-1]["to"] = pi
        tick += m["ticks"]
    for s in sections:
        s["endTick"] = played[s["to"]]["start"] + played[s["to"]]["ticks"]
    return {"played": played, "sections": sections, "total": tick, "key": k["name"], "semis": T.key_distance(song["key"], k),
            "tempo": song["meta"].get("tempo")}


def _played_measure(m: dict[str, Any], o: dict[str, int], tick: int, carry: Any, key: T.Key, song: Song,
                    strum: str | None, arp: str | None) -> dict[str, Any]:
    pm: dict[str, Any] = {"idx": o["idx"], "pass": o["pass"], "si": m["si"], "start": tick, "ticks": m["ticks"],
                          "time": m["time"], "line": m["line"].get("src"), "mi": m.get("mi"), "notes": [], "chords": [],
                          "beats": [], "slots": []}
    chords = sorted(m["chords"], key=lambda c: c["tick"])
    events = []
    if not chords or chords[0]["tick"] > 0:
        events.append({"tick": 0, "parsed": carry, "carried": True})
    events.extend({"tick": c["tick"], "parsed": c["parsed"]} for c in chords)
    if m["endChords"]:
        new_carry = m["endChords"][-1]["parsed"]
    elif chords:
        new_carry = chords[-1]["parsed"]
    else:
        new_carry = carry
    pm["_carry"] = new_carry
    sw = swing_of(song, m["si"])

    def swt(t: float) -> float:
        return swing_tick(t, sw, m["time"])

    for i, e in enumerate(events):
        end = events[i + 1]["tick"] if i + 1 < len(events) else m["ticks"]
        if e["parsed"] and not e["parsed"].get("nc") and not e["parsed"].get("unparsed"):
            pm["chords"].append({"tick": tick + swt(e["tick"]), "dur": max(0, swt(end) - swt(e["tick"])),
                                 "name": T.chord_to_string(e["parsed"]), "carried": bool(e.get("carried"))})
    beat = Q // 2 * 3 if m["time"]["den"] == 8 else Q
    b = 0
    while b * beat < m["ticks"] - 1:
        pm["beats"].append({"tick": tick + b * beat, "accent": b == 0})
        b += 1
    up = capo_raise(song, m["si"])
    for n in m["notes"]:
        if n["kind"] != "note":
            continue
        t0, t1 = swt(n["tick"]), swt(n["tick"] + n["ticks"])
        ev = {"tick": tick + t0, "dur": t1 - t0, "midi": midi_of(n, key) + up, "tiedFrom": bool(n.get("tiedFrom"))}
        if n.get("stacked"):
            ev["stacked"] = [p + up for p in stacked_midis(n, key)]
        pm["notes"].append(ev)
    _pattern_slots(pm, m, events, chords, tick, song, strum, arp)
    for s in pm["slots"]:
        s["tick"] = tick + swt(s["tick"] - tick)
    return pm


def capo_raise(song: Song, si: int) -> int:
    """Semitones ``capo-mode: raise`` adds to playback (section ``@capo`` overrides the header ``capo``)."""
    if str(song["meta"].get("capo-mode") or "").strip().lower() != "raise":
        return 0
    c = (song["sections"][si].get("attrs") or {}).get("capo") if 0 <= si < len(song["sections"]) else None
    return c if isinstance(c, int) else int(song["meta"].get("capo") or 0)


def swing_of(song: Song, si: int) -> float | None:
    """Swing ratio for section ``si`` (section ``@swing`` overrides the header ``swing``)."""
    v = (song["sections"][si].get("attrs") or {}).get("swing") if 0 <= si < len(song["sections"]) else None
    if isinstance(v, (int, float)):
        return float(v)
    v = song["meta"].get("swing")
    return float(v) if isinstance(v, (int, float)) else None


def swing_tick(t: float, sw: float | None, time: dict[str, int]) -> float:
    """Spec §2.2 swing: an off-beat eighth (half-way through a quarter beat) moves to ``sw`` of the beat.

    Same rule as practice.js swingTick (x/4 meters only); ``t`` is relative to the measure start.
    """
    if sw is None or abs(sw - 0.5) < 0.01 or time["den"] != 4:
        return t
    off = t % Q
    if abs(off - Q / 2) < 0.5:
        return t - off + Q * sw
    return t


def _pattern_slots(pm: dict[str, Any], m: dict[str, Any], events: list[dict[str, Any]], chords: list[dict[str, Any]],
                   tick: int, song: Song, strum: str | None, arp: str | None) -> None:
    sec = song["sections"][m["si"]]
    line = m["line"]
    if arp is not None or strum is not None:  # pattern forced by the caller
        arp_s, strum_s = arp, strum
    else:  # the file's pattern: nearest scope wins (a line strum: beats a section @arp)
        found = PT.resolve_line_pattern(song, sec, line)
        arp_s = found[1] if found and found[0] == "arp" else None
        strum_s = found[1] if found and found[0] == "strum" else None

    def chord_at(t: float) -> str | None:
        ev = [e for e in events if e["tick"] <= t + 0.5]
        p = ev[-1]["parsed"] if ev else None
        return T.chord_to_string(p) if p and not p.get("nc") and not p.get("unparsed") else None

    if arp_s:
        pp = PT.parse_pattern(arp_s, m["time"])
        for st in PT.arp_bar_steps(pp, [c["tick"] for c in chords], m["ticks"], m["time"]):
            pm["slots"].append({"tick": tick + st["tick"], "tok": st["tok"], "chord": chord_at(st["tick"]), "kind": "pick",
                                "accent": st["tick"] == 0, "seg": st["seg"]})
    elif strum_s:
        pp = PT.parse_pattern(strum_s, m["time"])
        full = measure_ticks(m["time"])
        pickup = pm["idx"] == 0 and not m.get("chordOnly") and m["ticks"] < full  # the song's first, short bar
        for st in PT.strum_bar_steps(pp, m["ticks"], m["time"], pickup, full):
            pm["slots"].append({"tick": tick + st["tick"], "tok": st["tok"], "chord": chord_at(st["tick"]),
                                "kind": "strum", "accent": st["i"] == 0})
