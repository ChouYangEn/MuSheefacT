"""Guitar voicings (port of reference chords.js) + playability cost, capo suggestions, easy voicings.

Voicing DB / movable shapes / root frets come from data/chords.json; cost weights, capo
parameters and "easier relative" rules from data/subst_rules.json (alternatives, kinds
``playability`` / ``capo`` / ``playability_sub``).
"""
from __future__ import annotations

import re
from typing import Any, Iterable

from . import datafiles
from . import theory as T

Voicing = dict[str, Any]


def _db() -> dict[str, Any]:
    return datafiles.get("chords")


def rule_table(kind: str) -> dict[str, Any]:
    """First ``alternatives`` entry of a given kind from data/subst_rules.json."""
    for r in datafiles.get("subst_rules").get("alternatives", []):
        if r.get("kind") == kind:
            return r
    return {}


def string_count() -> int:
    return len(_db().get("tuning") or [0] * 6)


def _gen_quality(q: str | None) -> str:
    """Quality normalisation used by the shape generator (same quirks as chords.js)."""
    q = q or ""
    q = re.sub(r"maj7", "maj7", q, count=1, flags=re.I)
    q = re.sub(r"^M7$", "maj7", q)
    q = re.sub(r"^min", "m", q)
    q = re.sub(r"^-", "m", q)
    q = q.replace("Δ", "maj7", 1).replace("°", "dim", 1).replace("ø", "m7b5", 1)
    q = re.sub(r"\+$", "aug", q)
    if q == "2":
        q = "sus2"
    if q == "min7":
        q = "m7"
    return q


def _fret_list(s: Any, n: int) -> list[int]:
    if isinstance(s, list):
        return [int(f) for f in s[:n]]
    s = str(s)
    if re.match(r"^[x0-9]+$", s, re.I) and len(s) == n:
        return [-1 if c.lower() == "x" else int(c) for c in s]
    parts = [p for p in re.split(r"[\s,\-]+", s) if p]
    if len(parts) == n:
        return [-1 if p.lower() == "x" else int(p) for p in parts]
    return [-1 if c.lower() == "x" else int(c) for c in s[:n]]


def voicing_from_spec(spec: dict[str, Any]) -> Voicing:
    n = string_count()
    frets = _fret_list(spec["frets"], n)
    fingers = [int(c) if c in "1234" else 0 for c in str(spec["fingers"])] if spec.get("fingers") else None
    played = [f for f in frets if f > 0]
    min_f = min(played) if played else 1
    max_f = max(played) if played else 1
    base = spec.get("base") or (min_f if max_f > 4 else 1)
    if spec.get("base") and spec["base"] > 1 and max_f <= 4 and min_f >= 1:
        frets = [f + spec["base"] - 1 if f > 0 else f for f in frets]
        base = spec["base"]
    barre = None
    low = min([f for f in frets if f > 0] + [99])
    if low != 99:
        idx = [i for i, f in enumerate(frets) if f == low]
        if len(idx) >= 3 and idx[-1] - idx[0] >= 2:
            ok_finger = not fingers or all(i < len(fingers) and fingers[i] == 1 for i in idx)
            no_open = all(f != 0 for f in frets[idx[0]:idx[-1] + 1])
            if ok_finger and no_open:
                barre = {"fret": low, "from": idx[0], "to": idx[-1]}
    return {"frets": frets, "fingers": fingers, "base": base, "barre": barre}


def _shift(shape: str, k: int) -> str:
    return "".join("x" if c == "x" else str(int(c) + k) if int(c) + k < 10 else "x" for c in shape)


def generate(parsed: T.Chord) -> Voicing | None:
    """Movable E/A-form voicing for chords missing from the DB."""
    root = parsed["root"] + parsed["acc"]
    q = _gen_quality(parsed.get("quality"))
    db = _db()
    cands: list[Voicing] = []
    for form in ("E", "A"):
        shape = (db.get("shapes") or {}).get(form, {}).get(q)
        rf = (db.get("root_fret") or {}).get(form, {}).get(root)
        if shape is None or rf is None:
            continue
        frets = [-1 if c == "x" else int(c) + rf for c in shape]
        v = voicing_from_spec({"frets": frets})
        v["form"] = form
        if rf == 0:
            v["open"] = True
        if max(v["frets"]) <= 15:
            cands.append(v)
    cands.sort(key=lambda v: (0 if v.get("open") else 1, v["base"]))
    return cands[0] if cands else None


def _custom_table(custom: dict[str, Any] | None, instrument: str) -> dict[str, Any]:
    if not custom:
        return {}
    if instrument and instrument != "guitar":
        for k in (f"@{instrument}", "@uke" if instrument == "ukulele" else None):
            if k and isinstance(custom.get(k), dict):
                return custom[k]
        return {}
    return {k: v for k, v in custom.items() if not k.startswith("@")}


def voicing(name: str, custom: dict[str, Any] | None = None, instrument: str = "guitar") -> Voicing | None:
    """Find a voicing: song ``chord:`` header > data DB > enharmonic > slash base > generator."""
    n = (name or "").strip()
    table = _custom_table(custom, instrument)
    if n in table:
        return voicing_from_spec(table[n])
    if instrument not in ("guitar", "", None) and instrument != _db().get("instrument"):
        return None  # no DB for other instruments yet (custom `chord: X = .... @uke` only)
    dbv = _db()["voicings"]
    if n in dbv:
        return voicing_from_spec(dbv[n])
    parsed = T.parse_chord(n)
    if parsed.get("nc") or parsed.get("unparsed") or not parsed.get("root"):
        return None
    alt = T.chord_to_string(T.transpose_chord(parsed, 0, {"useFlats": "b" not in parsed["acc"], "relMajor": {"letter": "C"}}))
    if alt in dbv:
        return voicing_from_spec(dbv[alt])
    if parsed.get("bass"):
        v = voicing(parsed["root"] + parsed["acc"] + parsed["quality"], custom, instrument)
        if v:
            return dict(v, approx=True)
    if parsed.get("alt"):
        return voicing(T.chord_to_string(dict(parsed, alt=None)), custom, instrument)
    return generate(parsed)


def frets_text(v: Voicing | None) -> str:
    if not v:
        return "?"
    fr = v["frets"]
    sep = "-" if any(f >= 10 for f in fr) else ""
    return sep.join("x" if f < 0 else str(f) for f in fr)


def is_open(v: Voicing | None) -> bool:
    """Website rule: has an open string and every fretted note within the first 4 frets."""
    if not v:
        return False
    return any(f == 0 for f in v["frets"]) and all(f <= 4 for f in v["frets"])


# ---------------------------------------------------------------- playability

def _string_midis() -> list[int]:
    return list(_db().get("string_midi") or [])


def voicing_pcs(v: Voicing) -> list[int]:
    mids = _string_midis()
    return [(mids[i] + f) % 12 for i, f in enumerate(v["frets"]) if f >= 0 and i < len(mids)]


def lowest_pc(v: Voicing) -> int | None:
    mids = _string_midis()
    for i, f in enumerate(v["frets"]):
        if f >= 0 and i < len(mids):
            return (mids[i] + f) % 12
    return None


def cost(v: Voicing | None, parsed: T.Chord | None = None) -> float:
    """Single-voicing cost (research §2.6.1); unknown voicing -> big constant."""
    w = rule_table("playability").get("weights", {})
    if not v:
        return float(w.get("unknown_voicing", 8))
    frets = v["frets"]
    pressed = [f for f in frets if f > 0]
    c = 0.0
    if v.get("barre"):
        span_str = v["barre"]["to"] - v["barre"]["from"] + 1
        c += w.get("barre_big", 4) if span_str >= 5 else w.get("barre_small", 2)
    if pressed:
        span = max(pressed) - min(pressed)
        c += max(0, span - w.get("span_free", 3)) * w.get("span_each", 2)
    base = v.get("base") or 1
    c += w.get("base_over_9", 2) if base > 9 else w.get("base_over_5", 1) if base > 5 else 0
    fingers = len(pressed) - ((v["barre"]["to"] - v["barre"]["from"]) if v.get("barre") else 0)
    c += max(0, fingers - w.get("fingers_free", 3)) * w.get("finger_each", 0.5)
    played = [i for i, f in enumerate(frets) if f >= 0]
    if played:
        c += sum(1 for i in range(played[0], played[-1] + 1) if frets[i] < 0) * w.get("inner_mute", 2)
    c += sum(1 for f in frets if f == 0) * w.get("open_string", -0.3)
    if parsed and parsed.get("root") and not parsed.get("nc"):
        want = parsed.get("bassPc") if parsed.get("bass") else parsed.get("pc")
        low = lowest_pc(v)
        if low is not None and want is not None and low != want:
            c += w.get("bass_wrong_slash", 3) if parsed.get("bass") else w.get("bass_wrong", 1)
    return round(c, 2)


def level(v: Voicing | None, c: float | None = None) -> dict[str, Any]:
    c = cost(v) if c is None else c
    for lv in rule_table("playability").get("levels", []):
        if lv.get("max") is None or (c <= lv["max"] and (not lv.get("open") or is_open(v))):
            return {"level": lv["level"], "label": lv["label"], "cost": c}
    return {"level": 4, "label": "", "cost": c}


def chord_info(name: str, custom: dict[str, Any] | None = None) -> dict[str, Any]:
    v = voicing(name, custom)
    p = T.parse_chord(name)
    c = cost(v, p)
    info = {"name": name, "frets": frets_text(v), "voicing": v, **level(v, c)}
    if v is None:
        info["missing"] = True
    return info


# ---------------------------------------------------------------- capo

def capo_name(name: str, capo: int, key: T.Key) -> str:
    """Shape chord name to finger when a capo is on fret ``capo`` (sounding chord ``name`` in ``key``)."""
    if not capo:
        return name
    shape_key = T.transpose_key(key, -capo)
    return T.transpose_chord_name(name, -capo, shape_key, key)


def suggest_capo(chord_names: Iterable[str], key: T.Key, weights: dict[str, float] | None = None,
                 prefer_open: bool = False, custom: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Rank capo positions 0..max (sounding pitch unchanged) by total voicing cost (research §2.6.3)."""
    cfg = rule_table("capo")
    names = [n for n in chord_names if n]
    weights = weights or {}
    out = []
    for capo in range(0, int(cfg.get("max_capo", 7)) + 1):
        shape_key = T.transpose_key(key, -capo)
        total, barres, missing, shapes = 0.0, 0, 0, {}
        for n in dict.fromkeys(names):
            sn = capo_name(n, capo, key)
            v = voicing(sn, custom if capo == 0 else None)
            c = cost(v, T.parse_chord(sn))
            if prefer_open and not is_open(v):
                c += 1
            total += c * weights.get(n, 1)
            barres += 1 if v and v.get("barre") else 0
            missing += 0 if v else 1
            shapes[n] = sn
        pen = capo * cfg.get("per_fret", 0.4) + (cfg.get("zero_bonus", -3) if capo == 0 else 0)
        pen += max(0, capo - cfg.get("high_from", 5)) * cfg.get("high_each", 1)
        out.append({"capo": capo, "shape_key": shape_key["name"], "total": round(total + pen, 2), "barres": barres,
                    "missing": missing, "shapes": shapes,
                    "family_shape": shape_key["relMajor"]["tonic"] in cfg.get("shapes", [])})
    out.sort(key=lambda r: (r["total"], r["capo"]))
    return out[: int(cfg.get("top", 3))] if cfg.get("top") else out


# ---------------------------------------------------------------- easier relatives / easy voicings

def easier_relatives(name: str, key: T.Key | None = None) -> list[dict[str, Any]]:
    """Website ``substituteFor``: barre chords -> open relative (Fmaj7, Bm7 ...)."""
    v = voicing(name)
    if v is None or is_open(v):
        return []
    p = T.parse_chord(name)
    if p.get("nc") or p.get("unparsed") or p.get("bass"):
        return []
    q = T.normalize_quality(p.get("quality"))
    fam = "minor" if q.startswith("m") and not q.startswith("maj") else "major" if q in ("", "maj7", "add9", "6") else None
    out = []
    for r in rule_table("playability_sub").get("rules", []):
        if r["family"] != fam:
            continue
        for tq in r["try"]:
            cand = p["root"] + p["acc"] + tq
            cv = voicing(cand)
            if cand != name and is_open(cv):
                out.append({"name": cand, "why": r["why"].replace("{to}", cand), "frets": frets_text(cv)})
                break
    return out


def easy_voicing(name: str) -> Voicing | None:
    """Website ``autoSimplify``: keep only the top 4 (then 3) strings if root and third survive."""
    v = voicing(name)
    p = T.parse_chord(name)
    tones = T.chord_tones(p)
    if not v or not tones or not v.get("barre"):
        return None
    need = {tones["rootPc"], tones["pcs"][1]} if len(tones["pcs"]) > 1 else {tones["rootPc"]}
    n = len(v["frets"])
    for keep in (4, 3):
        fr = [-1] * (n - keep) + v["frets"][n - keep:]
        cand = voicing_from_spec({"frets": fr})
        if need <= set(voicing_pcs(cand)) and cost(cand) < cost(v):
            cand["easy"] = True
            return cand
    return None
