"""Music theory helpers (port of reference theory.js): keys, degrees <-> pitches, chords.

All tables (chord intervals, quality aliases, key signatures, spellings) come from
``data/theory.json``. Return values are plain dicts with the same field names as the JS port.
"""
from __future__ import annotations

import re
from typing import Any

from . import datafiles

LETTERS = ["C", "D", "E", "F", "G", "A", "B"]
LETTER_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11]
MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10]
ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII"]

Chord = dict[str, Any]
Key = dict[str, Any]


def _t() -> dict[str, Any]:
    return datafiles.get("theory")


def mod(n: int, m: int) -> int:
    return n % m


def acc_value(acc: str | None) -> int:
    return sum(1 if c == "#" else -1 if c == "b" else 0 for c in (acc or ""))


def acc_string(v: int) -> str:
    return "#" * v if v > 0 else "b" * (-v) if v < 0 else ""


def _signed(v: int) -> int:
    """Map an interval to -6..5."""
    return mod(v + 6, 12) - 6


_KEY_RE = re.compile(r"^([A-Ga-g])([#b]*)(m|min|minor|M|maj|major)?$")


def is_valid_key(s: str | None) -> bool:
    """True when :func:`parse_key` understands ``s`` (``D``, ``Bb``, ``F#m``, ``Cmajor``, ``CM``, ``Amin``)."""
    return bool(_KEY_RE.match((s or "").strip()))


def parse_key(s: str | None) -> Key:
    """'D', 'Bb', 'F#m' -> {tonic, mode, pc, letter, acc, name, relMajor, useFlats}."""
    m = _KEY_RE.match((s or "C").strip())
    if not m:
        return parse_key("C")
    letter = m.group(1).upper()
    acc = m.group(2) or ""
    mode = "minor" if m.group(3) and re.match(r"^(m|min|minor)$", m.group(3)) else "major"
    pc = mod(LETTER_PC[letter] + acc_value(acc), 12)
    tonic = letter + acc
    key: Key = {"tonic": tonic, "mode": mode, "pc": pc, "letter": letter, "acc": acc,
                "name": tonic + ("m" if mode == "minor" else "")}
    if mode == "minor":
        rel_pc = mod(pc + 3, 12)
        rel_letter = LETTERS[mod(LETTERS.index(letter) + 2, 7)]
        rel_acc = acc_string(_signed(rel_pc - LETTER_PC[rel_letter]))
        key["relMajor"] = {"tonic": rel_letter + rel_acc, "pc": rel_pc, "letter": rel_letter, "acc": rel_acc}
    else:
        key["relMajor"] = {"tonic": tonic, "pc": pc, "letter": letter, "acc": acc}
    sharps = _t()["key_sig_sharps"]
    key["useFlats"] = key["name"] in set(_t()["flat_keys"]) or (
        mode == "major" and sharps.get(tonic, 0) < 0)
    return key


def degree_to_pitch(key: Key, degree: int, accidental: str = "", octave_shift: int = 0) -> dict[str, Any]:
    """Degree (1-7, relative major) + accidental + octave -> {letter, acc, accValue, octave, midi, vfKey}."""
    rel = key["relMajor"]
    tli = LETTERS.index(rel["letter"])
    letter = LETTERS[mod(tli + degree - 1, 7)]
    wrap = (tli + degree - 1) // 7
    target = mod(rel["pc"] + MAJOR_STEPS[degree - 1] + acc_value(accidental), 12)
    acc_v = _signed(target - LETTER_PC[letter])
    octave = 4 + wrap + (octave_shift or 0)
    midi = 12 * (octave + 1) + LETTER_PC[letter] + acc_v
    return {"letter": letter, "acc": acc_string(acc_v), "accValue": acc_v, "octave": octave, "midi": midi,
            "vfKey": f"{(letter + acc_string(acc_v)).lower()}/{octave}"}


def pitch_to_degree(ref_key: Key, pitch: dict[str, Any], prefer_flats: bool = False) -> dict[str, Any]:
    """Inverse of :func:`degree_to_pitch` -> {degree, acc, oct}."""
    rel = ref_key["relMajor"]
    pc = mod(pitch["midi"], 12)
    degree = mod(LETTERS.index(pitch["letter"]) - LETTERS.index(rel["letter"]), 7) + 1
    acc_v = _signed(pc - rel["pc"] - MAJOR_STEPS[degree - 1])
    ugly = abs(acc_v) > 1 or (acc_v == 1 and degree in (3, 7)) or (acc_v == -1 and degree in (4, 1))
    if ugly:
        iv = mod(pc - rel["pc"], 12)
        if iv in MAJOR_STEPS:
            degree, acc_v = MAJOR_STEPS.index(iv) + 1, 0
        elif prefer_flats:
            degree, acc_v = MAJOR_STEPS.index(iv + 1) + 1, -1
        else:
            degree, acc_v = MAJOR_STEPS.index(iv - 1) + 1, 1
    acc = acc_string(acc_v)
    octv = round((pitch["midi"] - degree_to_pitch(ref_key, degree, acc, 0)["midi"]) / 12)
    return {"degree": degree, "acc": acc, "oct": octv}


_NC_RE = re.compile(r"^n\.?c\.?$", re.I)
_ALT_RE = re.compile(r"^(.*?)\(([^()]*)\)\s*$")
_CHORD_RE = re.compile(r"^([A-G])([#b]*)((?:[^/]|/(?![A-G]))*)(?:/([A-G][#b]*))?$")  # "/" is a bass only before A-G (C6/9)


def parse_chord(sym: str | None) -> Chord:
    """'A/C#', 'Em7(C)', 'Bm7b5', 'N.C.' -> {raw, root, acc, quality, bass, alt, nc, pc?, bassPc?, unparsed?}."""
    s = (sym or "").strip()
    out: Chord = {"raw": s, "root": None, "acc": "", "quality": "", "bass": None, "alt": None, "nc": False}
    if not s or _NC_RE.match(s):
        out["nc"] = True
        return out
    main, alt = s, None
    pm = _ALT_RE.match(s)
    if pm and re.match(r"^[A-G]", pm.group(2)):
        main, alt = pm.group(1), pm.group(2)
    m = _CHORD_RE.match(main)
    if not m:
        out["unparsed"] = True
        return out
    out["root"], out["acc"], out["quality"], out["bass"] = m.group(1), m.group(2) or "", m.group(3) or "", m.group(4)
    out["pc"] = mod(LETTER_PC[out["root"]] + acc_value(out["acc"]), 12)
    if out["bass"]:
        b = re.match(r"^([A-G])([#b]*)$", out["bass"])
        out["bassPc"] = mod(LETTER_PC[b.group(1)] + acc_value(b.group(2)), 12)
    if alt:
        out["alt"] = parse_chord(alt)
    return out


def chord_to_string(c: Chord | None) -> str:
    if not c or c.get("nc"):
        return c["raw"] if c and c.get("raw") else "N.C."
    if c.get("unparsed"):
        return c["raw"]
    s = c["root"] + c["acc"] + c["quality"]
    if c.get("bass"):
        s += "/" + c["bass"]
    if c.get("alt"):
        s += "(" + chord_to_string(c["alt"]) + ")"
    return s


def pc_to_name(pc: int, use_flats: bool = False) -> str:
    names = _t()["flat_names"] if use_flats else _t()["sharp_names"]
    return names[mod(pc, 12)]


def spell(pc: int, letter_offset: int | None, from_key: Key | None, to_key: Key | None) -> str:
    """Letter-preserving spelling with fallback to the key's flat/sharp preference."""
    if from_key and to_key and letter_offset is not None:
        letter = LETTERS[mod(LETTERS.index(to_key["relMajor"]["letter"]) + letter_offset, 7)]
        acc_v = _signed(pc - LETTER_PC[letter])
        name = letter + acc_string(acc_v)
        if abs(acc_v) <= 1 and name not in ("E#", "B#", "Cb", "Fb"):
            return name
    return pc_to_name(pc, bool(to_key and to_key.get("useFlats")))


def transpose_chord(c: Chord | None, semis: int, to_key: Key | None = None, from_key: Key | None = None) -> Chord | None:
    if not c or c.get("nc") or c.get("unparsed"):
        return c
    out = dict(c)
    pc = mod(c["pc"] + semis, 12)
    off = mod(LETTERS.index(c["root"]) - LETTERS.index(from_key["relMajor"]["letter"]), 7) if from_key else None
    name = spell(pc, off, from_key, to_key)
    out["root"], out["acc"], out["pc"] = name[0], name[1:], pc
    if c.get("bass"):
        bpc = mod(c["bassPc"] + semis, 12)
        boff = mod(LETTERS.index(c["bass"][0]) - LETTERS.index(from_key["relMajor"]["letter"]), 7) if from_key else None
        out["bass"], out["bassPc"] = spell(bpc, boff, from_key, to_key), bpc
    if c.get("alt"):
        out["alt"] = transpose_chord(c["alt"], semis, to_key, from_key)
    out["raw"] = chord_to_string(out)
    return out


def _deg_of(pc: int, tonic_pc: int, steps: list[int]) -> tuple[int, str]:
    iv = mod(pc - tonic_pc, 12)
    if iv in steps:
        return steps.index(iv) + 1, ""
    if steps == MINOR_STEPS:
        # minor: raised 3 / 6 / 7 (harmonic & melodic minor: C# F# G# in Am) are written #III #vi #vii
        for i in (2, 5, 6):
            if mod(steps[i] + 1, 12) == iv:
                return i + 1, "#"
    for i, s in enumerate(steps):
        if i and mod(s - 1, 12) == iv:  # never "b1"
            return i + 1, "b"
    for i, s in enumerate(steps):
        if mod(s + 1, 12) == iv:
            return i + 1, "#"
    return 1, ""


def chord_to_numeral(c: Chord | None, key: Key, style: str = "roman") -> str:
    """Roman ('ii7', 'V/VII') or Nashville ('2m7') numeral of a chord in a key (minor keys: tonic-based)."""
    if not c or c.get("nc") or c.get("unparsed"):
        return c["raw"] if c else ""
    steps = MINOR_STEPS if key["mode"] == "minor" else MAJOR_STEPS
    deg, acc = _deg_of(c["pc"], key["pc"], steps)
    q = c.get("quality") or ""
    is_minor = bool(re.match(r"^(m|min|-)(?!aj)", q))
    is_dim = bool(re.match(r"^(dim|°|o)", q)) or "m7b5" in q or "ø" in q
    if style == "nashville":
        text = f"{acc}{deg}{q}"
    else:
        rn, rest = ROMAN[deg - 1], q
        if is_minor or is_dim:
            rn = rn.lower()
            if is_minor:
                rest = re.sub(r"^(m|min|-)", "", q, count=1)
        text = acc + rn + rest
    if c.get("bass"):
        bdeg, bacc = _deg_of(c["bassPc"], key["pc"], steps)
        text += "/" + bacc + (str(bdeg) if style == "nashville" else ROMAN[bdeg - 1])
    if c.get("alt"):
        text += "(" + chord_to_numeral(c["alt"], key, style) + ")"
    return text


def pretty_chord_name(s: str | None) -> str:
    return re.sub(r"([A-G])b", r"\1♭", re.sub(r"([A-G])#", r"\1♯", s or ""))


def transpose_key(key: Key, semis: int) -> Key:
    pc = mod(key["pc"] + semis, 12)
    names = _t()["transpose_key_names"]["minor" if key["mode"] == "minor" else "major"]
    return parse_key(names[pc] + ("m" if key["mode"] == "minor" else ""))


def key_distance(a: Key, b: Key) -> int:
    return mod(b["pc"] - a["pc"], 12)


def chord_intervals() -> dict[str, list[int]]:
    return _t()["chord_intervals"]


def normalize_quality(q: str | None) -> str:
    q = re.sub(r"[()]", "", (q or "").strip())
    aliases, ivs = _t()["quality_aliases"], chord_intervals()
    if q in aliases:
        return aliases[q]
    if q in ivs:
        return q
    base = re.sub(r"(omit|no)\d+", "", q)
    if base in ivs:
        return base
    m = re.match(r"^(m|maj|sus|add|dim|aug)?(\d+)?", base)
    if m:
        g = (m.group(1) or "") + (m.group(2) or "")
        if g in ivs:
            return g
        if m.group(1) == "m":
            return "m"
    return ""


def chord_tones(parsed: Chord | None) -> dict[str, Any] | None:
    if not parsed or parsed.get("nc") or parsed.get("unparsed") or parsed.get("root") is None:
        return None
    q = normalize_quality(parsed.get("quality"))
    ivs = chord_intervals().get(q) or chord_intervals()[""]
    return {"quality": q, "intervals": ivs, "pcs": [mod(parsed["pc"] + i, 12) for i in ivs],
            "rootPc": parsed["pc"], "bassPc": parsed["bassPc"] if parsed.get("bass") else parsed["pc"]}


def transpose_chord_name(name: str, semis: int, to_key: Key | None = None, from_key: Key | None = None) -> str:
    c = parse_chord(name)
    if c.get("nc") or c.get("unparsed") or not c.get("root"):
        return name
    return chord_to_string(transpose_chord(c, semis, to_key, from_key))
