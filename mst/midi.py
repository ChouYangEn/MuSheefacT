"""Song -> Standard MIDI File (format 1), pure Python. Tracks: tempo/meta, melody, chords, click.

Channels / programs / velocities come from config ``export.midi``.
"""
from __future__ import annotations

import math
import struct
from typing import Any

from . import config
from . import theory as T
from .grammar import Q
from .parser import Song
from .timeline import build_timeline


def vlq(n: int) -> bytes:
    """MIDI variable-length quantity."""
    n = max(0, int(n))
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    return bytes(reversed(out))


def _track(events: list[tuple[int, int, bytes]]) -> bytes:
    """events: (abs_tick, order, raw bytes) -> MTrk chunk with delta times + end-of-track."""
    events = sorted(events, key=lambda e: (e[0], e[1]))
    body = bytearray()
    last = 0
    for t, _o, data in events:
        t = _round(t)
        body += vlq(t - last) + data
        last = t
    body += vlq(0) + b"\xff\x2f\x00"
    return b"MTrk" + struct.pack(">I", len(body)) + bytes(body)


def _round(x: float) -> int:
    return int(math.floor(x + 0.5))


def _note(t: float, dur: float, ch: int, note: int, vel: int) -> list[tuple[int, int, bytes]]:
    """Note on/off at ABSOLUTE ticks rounded once (tuplet / swing ticks are fractional), so deltas never drift."""
    note = max(0, min(127, note))
    on, off = _round(t), _round(t + dur)
    return [(on, 1, bytes([0x90 | ch, note, vel])), (max(on + 1, off), 0, bytes([0x80 | ch, note, 0]))]


def _meta_track(song: Song, scale: int, bpm: int, tl: dict[str, Any]) -> bytes:
    ev: list[tuple[int, int, bytes]] = []
    title = (song["meta"].get("title") or "MuSheetfacT").encode("utf-8")[:120]
    ev.append((0, 0, b"\xff\x03" + vlq(len(title)) + title))
    mpq = int(60_000_000 / max(1, bpm))
    ev.append((0, 0, b"\xff\x51\x03" + mpq.to_bytes(3, "big")))
    prev = None
    for pm in tl["played"] or [{"start": 0, "time": song["time"]}]:
        t = pm.get("time") or song["time"]
        if t != prev:  # time signature at the start and wherever it changes (<3/4>, section @time=)
            ev.append((pm["start"] * scale, 0, _time_sig(t)))
            prev = t
    for pm in tl["played"]:
        for d in pm.get("tempo_changes", []):
            ev.append((d["tick"] * scale, 0, b"\xff\x51\x03" + int(60_000_000 / d["bpm"]).to_bytes(3, "big")))
    return _track(ev)


def _time_sig(t: dict[str, int]) -> bytes:
    den_pow = max(0, int(t["den"]).bit_length() - 1)
    return bytes([0xFF, 0x58, 0x04, max(1, min(255, int(t["num"]))), den_pow, 24, 8])


def _chord_pitches(name: str, octave: int) -> list[int]:
    p = T.parse_chord(name)
    tones = T.chord_tones(p)
    if not tones:
        return []
    root = 12 * (octave + 1) + tones["rootPc"]
    notes = [root + iv for iv in tones["intervals"]]
    bass = 12 * octave + tones["bassPc"]
    return [bass] + notes


def song_to_midi(song: Song, key: str | None = None, bpm: int | None = None, click: bool = True,
                 repeats: bool = True) -> bytes:
    """Render a parsed song to SMF bytes."""
    cfg = config.get().get("export", {}).get("midi", {})
    ppq = int(cfg.get("ppq", 480))
    scale = max(1, ppq // Q)
    bpm = int(bpm or song["meta"].get("tempo") or config.get().get("practice", {}).get("default_bpm", 80))
    tl = build_timeline(song, key=key, repeats=repeats)
    _tempo_changes(song, tl, bpm)
    mel_ch, ch_ch, cl_ch = int(cfg.get("melody_channel", 0)), int(cfg.get("chord_channel", 1)), int(cfg.get("click_channel", 9))
    mel: list[tuple[int, int, bytes]] = [(0, 0, bytes([0xC0 | mel_ch, int(cfg.get("melody_program", 0))]))]
    chd: list[tuple[int, int, bytes]] = [(0, 0, bytes([0xC0 | ch_ch, int(cfg.get("chord_program", 25))]))]
    clk: list[tuple[int, int, bytes]] = []
    for pm in tl["played"]:
        for n in pm["notes"]:
            if n["midi"] is None:
                continue
            for pitch in [n["midi"]] + list(n.get("stacked") or []):
                mel += _note(n["tick"] * scale, n["dur"] * scale, mel_ch, pitch, int(cfg.get("melody_velocity", 96)))
        for c in pm["chords"]:
            for pitch in _chord_pitches(c["name"], int(cfg.get("chord_octave", 3))):
                chd += _note(c["tick"] * scale, c["dur"] * scale, ch_ch, pitch, int(cfg.get("chord_velocity", 64)))
        if click:
            for b in pm["beats"]:
                note = int(cfg.get("click_accent_note" if b["accent"] else "click_note", 76))
                clk += _note(b["tick"] * scale, scale * Q // 4, cl_ch, note, int(cfg.get("click_velocity", 70)))
    tracks = [_meta_track(song, scale, bpm, tl), _track(mel), _track(chd)] + ([_track(clk)] if click else [])
    header = b"MThd" + struct.pack(">IHHH", 6, 1, len(tracks), ppq)
    return header + b"".join(tracks)


def _tempo_changes(song: Song, tl: dict[str, Any], bpm: int | None = None) -> None:
    """Attach tempo changes to the played measures (absolute ticks).

    A section's ``@tempo`` applies from the first played measure of each run of that section;
    a section without ``@tempo`` goes back to the base tempo. ``<=80>`` lasts until the next
    section starts. Only real changes are emitted.
    """
    base = int(bpm or song["meta"].get("tempo") or config.get().get("practice", {}).get("default_bpm", 80))
    cur = base
    for pm in tl["played"]:
        sec = song["sections"][pm["si"]]
        changes: list[dict[str, int]] = []

        def change(t: int, b: int) -> None:
            nonlocal cur
            if b > 0 and b != cur:
                changes.append({"tick": t, "bpm": b})
                cur = b

        if pm.get("secStart"):
            sec_tempo = (sec.get("attrs") or {}).get("tempo")
            change(pm["start"], int(sec_tempo) if isinstance(sec_tempo, int) else base)
        line = next((ln for ln in sec["lines"] if ln.get("src") == pm["line"]), None)
        if line and pm.get("mi") is not None and line.get("measures"):
            m = line["measures"][pm["mi"]]
            for d in sorted(m.get("directions") or [], key=lambda d: d["tick"]):
                if d.get("kind") == "tempo":
                    change(pm["start"] + d["tick"], d["bpm"])
        pm["tempo_changes"] = changes
