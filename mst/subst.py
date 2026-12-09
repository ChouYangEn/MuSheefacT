"""Chord substitution / passing chords / progression swap / simplify / analysis (port of subst.js + research P0).

Every rule, ``why`` string, weight and table comes from data/subst_rules.json (top-level
``passing`` + the typed ``alternatives`` list) and data/progressions.json.
Text edits keep character positions (like the JS version) so they can be applied in place.
"""
from __future__ import annotations

import math
import re
from typing import Any

from . import chords as C
from . import datafiles
from . import theory as T
from .grammar import Q
from .parser import Song, is_note_token, is_section_header, parse, tokenize_melody

MAJOR_STEPS = T.MAJOR_STEPS
MINOR_STEPS = T.MINOR_STEPS
CHORD_KINDS = ("beautify", "functional")


# ---------------------------------------------------------------- data access

def _rules() -> dict[str, Any]:
    return datafiles.get("subst_rules")


def alt_rules(*kinds: str) -> list[dict[str, Any]]:
    return [r for r in _rules().get("alternatives", []) if r.get("kind") in kinds]


def table(kind: str) -> dict[str, Any]:
    return C.rule_table(kind)


def passing_rules() -> list[dict[str, Any]]:
    legacy = [dict(r, id=f"S-P{i + 1}", legacy=True) for i, r in enumerate(_rules().get("passing", []))]
    return legacy + alt_rules("passing")


def progressions() -> list[dict[str, Any]]:
    return datafiles.get("progressions")["progressions"]


# ---------------------------------------------------------------- degree helpers

def family(q: str | None) -> str:
    q = T.normalize_quality(q or "")
    if re.match(r"^(dim|m7b5|dim7)", q):
        return "dim"
    if re.match(r"^m(?!aj)", q):
        return "minor"
    if re.match(r"^(7|9|11|13|7sus4|9sus4|7b9|7#9|7#5)$", q):
        return "dom"
    return "major"


def deg_of(pc: int, key: T.Key) -> int:
    """Relative-major degree 1-7, or 0 when chromatic (subst.js degOf)."""
    iv = (pc - key["relMajor"]["pc"]) % 12
    return MAJOR_STEPS.index(iv) + 1 if iv in MAJOR_STEPS else 0


def deg_tonic(pc: int, key: T.Key) -> int:
    steps = MINOR_STEPS if key["mode"] == "minor" else MAJOR_STEPS
    iv = (pc - key["pc"]) % 12
    return steps.index(iv) + 1 if iv in steps else 0


def deg_pc(deg: int, key: T.Key, acc: str | None = None, basis: str = "rel") -> int:
    if basis == "tonic":
        steps = MINOR_STEPS if key["mode"] == "minor" else MAJOR_STEPS
        base = key["pc"] + steps[deg - 1]
    else:
        base = key["relMajor"]["pc"] + MAJOR_STEPS[deg - 1]
    return (base + (1 if acc == "#" else -1 if acc == "b" else 0)) % 12


def name_of(pc: int, key: T.Key, acc: str | None = None) -> str:
    if acc == "#":
        return T.pc_to_name(pc, False)
    if acc == "b":
        return T.pc_to_name(pc, True)
    return T.pc_to_name(pc, bool(key.get("useFlats")))


def resolve_token(tok: str, key: T.Key, basis: str = "rel") -> str:
    """Degree token '1 5/7 6m 4maj7 #4dim' -> chord name in ``key`` (non-matching tokens are chord names)."""
    m = re.match(r"^([#b]?)([1-7])([^/]*)(?:/([#b]?)([1-7]))?$", tok)
    if not m:
        return tok
    root = name_of(deg_pc(int(m.group(2)), key, m.group(1), basis), key, m.group(1) or None)
    bass = ""
    if m.group(5):
        bass = "/" + name_of(deg_pc(int(m.group(5)), key, m.group(4), basis), key, m.group(4) or None)
    return root + (m.group(3) or "") + bass


def progression_chords(key: T.Key, spec: str) -> list[str]:
    return [resolve_token(t, key) for t in spec.split() if t]


def scale_pcs(key: T.Key) -> set[int]:
    """Key scale; minor keys also allow the raised 6th and 7th (melodic / harmonic minor)."""
    if key["mode"] == "minor":
        pcs = {(key["pc"] + s) % 12 for s in MINOR_STEPS}
        return pcs | {(key["pc"] + 9) % 12, (key["pc"] + 11) % 12}
    return {(key["pc"] + s) % 12 for s in MAJOR_STEPS}


def diatonic_check(new: str, old: T.Chord, key: T.Key) -> list[int]:
    """Pitch classes the new chord ADDS that are outside the key (empty list = passes)."""
    nt = T.chord_tones(T.parse_chord(new))
    ot = T.chord_tones(old) or {"pcs": []}
    if not nt:
        return []
    pcs = set(nt["pcs"]) | ({nt["bassPc"]} if nt.get("bassPc") is not None else set())
    added = pcs - set(ot["pcs"]) - ({ot.get("bassPc")} if ot.get("bassPc") is not None else set())
    return sorted(added - scale_pcs(key))


# ---------------------------------------------------------------- alternatives (category a/b)

def _match(rule: dict[str, Any], ctx: dict[str, Any]) -> bool:
    where = rule.get("where") or {}
    if where.get("mode", "any") not in ("any", ctx["mode"]):
        return False
    m = rule.get("match") or {}
    deg = ctx["deg_t"] if where.get("basis") == "tonic" else ctx["deg_r"]
    checks = [
        ("slash" not in m and not ctx["slash"]) or (m.get("slash") == ctx["slash"]),
        "deg" not in m or m["deg"] == deg,
        "deg_not" not in m or deg not in m["deg_not"],
        "family" not in m or m["family"] == ctx["family"],
        "family_in" not in m or ctx["family"] in m["family_in"],
        "family_not" not in m or m["family_not"] != ctx["family"],
        "quality_in" not in m or ctx["q"] in m["quality_in"],
    ]
    return all(checks)


def _context_ok(rule: dict[str, Any], occ: dict[str, Any] | None, parsed: T.Chord) -> bool:
    cx = rule.get("context")
    if not cx:
        return True
    needs_neighbour = any(k.startswith(("next_", "prev_")) for k in cx)
    if occ is None:
        return not needs_neighbour
    nxt, prv = occ.get("next"), occ.get("prev")
    if cx.get("not_first") and occ.get("first"):
        return False
    if cx.get("not_last") and occ.get("last"):
        return False
    if "next_family" in cx and not (nxt and family(nxt.get("quality")) == cx["next_family"]):
        return False
    if "next_root_interval" in cx and not (nxt and nxt.get("pc") is not None
                                           and (nxt["pc"] - parsed["pc"]) % 12 == cx["next_root_interval"]):
        return False
    if cx.get("prev_same_root_major") and not (prv and prv.get("pc") == parsed["pc"] and family(prv.get("quality")) == "major"):
        return False
    return True


def _target_name(rule: dict[str, Any], parsed: T.Chord, key: T.Key, q: str) -> str | None:
    to = rule.get("to") or {}
    r = parsed["root"] + (parsed.get("acc") or "")
    basis = (rule.get("where") or {}).get("basis", "rel")
    if to.get("drop_bass"):
        return r + q
    if "token" in to:
        return resolve_token(to["token"], key, basis)
    if to.get("fill_third"):
        third = 4 if (parsed["pc"] + 4) % 12 in scale_pcs(key) else 3
        return r + ("" if third == 4 else "m")
    name = r + to.get("quality", q)
    if to.get("keep_bass") and parsed.get("bass"):
        return name + "/" + parsed["bass"]
    if "bass_deg" in to:
        return name + "/" + name_of(deg_pc(to["bass_deg"], key, None, basis), key)
    return name


def chord_ctx(parsed: T.Chord, key: T.Key) -> dict[str, Any]:
    q = T.normalize_quality(parsed.get("quality") or "")
    return {"q": q, "family": family(q), "deg_r": deg_of(parsed["pc"], key), "deg_t": deg_tonic(parsed["pc"], key),
            "mode": key["mode"], "slash": bool(parsed.get("bass"))}


def alternatives(parsed: T.Chord | None, key: T.Key, occ: dict[str, Any] | None = None, diatonic: bool = True,
                 kinds: tuple[str, ...] = CHORD_KINDS) -> list[dict[str, Any]]:
    """Alternatives for one chord in the song's key -> [{name, why, id, kind, legacy, chromatic?}]."""
    if not parsed or parsed.get("nc") or parsed.get("unparsed") or not parsed.get("root"):
        return []
    ctx = chord_ctx(parsed, key)
    rules = [r for r in alt_rules(*kinds) if _match(r, ctx) and _context_ok(r, occ, parsed)]
    if any(r.get("exclusive") for r in rules):
        rules = [r for r in rules if r.get("exclusive")]
    if not rules:
        rules = [r for r in alt_rules("by_quality") if ctx["q"] in (r.get("match") or {}).get("quality_in", [])
                 and not ctx["slash"]]
    orig = T.chord_to_string(parsed)
    out: list[dict[str, Any]] = []
    for r in rules:
        name = _target_name(r, parsed, key, ctx["q"])
        if not name or name == orig or any(o["name"] == name for o in out):
            continue
        if r.get("open_only") and not C.is_open(C.voicing(name)):
            continue
        outside = diatonic_check(name, parsed, key) if diatonic and not r.get("chromatic") else []
        if outside:
            continue
        item = {"name": name, "why": r["why"], "id": r["id"], "kind": r["kind"], "legacy": bool(r.get("legacy"))}
        if r.get("chromatic"):
            item["chromatic"] = True
        out.append(item)
    return out


# ---------------------------------------------------------------- occurrences

def _melody_occurrences(line: dict[str, Any], si: int, out: list[dict[str, Any]], time: dict[str, int]) -> None:
    k = 0
    ms = line["measures"]
    for mi, m in enumerate(ms):
        for ci, c in enumerate(m["chords"]):
            nxt_tick = m["chords"][ci + 1]["tick"] if ci + 1 < len(m["chords"]) else m["ticks"]
            out.append({"name": c["name"], "parsed": c["parsed"], "src": line["src"], "kind": "melody", "k": k, "mi": mi,
                        "atEnd": bool(c.get("atEnd")), "tick": c["tick"], "span": max(0, nxt_tick - c["tick"]),
                        "section": si, "chord_src": c.get("src")})
            k += 1


def occurrences(song: Song) -> list[dict[str, Any]]:
    """Every chord occurrence in song order with its text location and (melody) tick span."""
    occ: list[dict[str, Any]] = []
    for si, sec in enumerate(song["sections"]):
        for line in sec["lines"]:
            if line["type"] == "melody" and not line.get("standalone"):
                _melody_occurrences(line, si, occ, song["time"])
            elif line["type"] == "chordlyric":
                k = 0
                for gi, sg in enumerate(line["segments"]):
                    if sg.get("chord"):
                        occ.append({"name": sg["chord"], "parsed": T.parse_chord(sg["chord"]), "src": line["src"],
                                    "kind": "chordlyric", "k": k, "gi": gi, "text": sg["text"], "section": si,
                                    "chord_src": dict(sg["src"], ln=line["src"]) if sg.get("src") else None})
                        k += 1
    for i, o in enumerate(occ):
        o["first"], o["last"] = i == 0, i == len(occ) - 1
        o["prev"] = occ[i - 1]["parsed"] if i > 0 else None
        o["next"] = occ[i + 1]["parsed"] if i + 1 < len(occ) else None
    return occ


def _public_occ(o: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in o.items() if k not in ("parsed", "prev", "next")}


def _fits(a: dict[str, Any], rule: dict[str, Any]) -> bool:
    """Research F-c8: is there room to insert before chord b?"""
    if a["kind"] == "chordlyric":
        return len((a.get("text") or "").strip()) >= int(rule.get("min_syllables", 2))
    return a.get("span", 0) >= int(rule.get("min_ticks", 72))


def ins_name(ins: dict[str, Any], key: T.Key) -> str:
    root = name_of(deg_pc(ins["deg"], key, ins.get("acc")), key, ins.get("acc"))
    bass = ""
    if ins.get("bass"):
        bass = "/" + name_of(deg_pc(ins["bass"], key, ins.get("bass_acc")), key, ins.get("bass_acc"))
    return root + ins.get("q", "") + bass


def passing_groups(song: Song, occ: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    key = song["key"]
    occ = occ if occ is not None else occurrences(song)
    groups: dict[str, dict[str, Any]] = {}
    rules = passing_rules()
    for a, b in zip(occ, occ[1:]):
        pa, pb = a["parsed"], b["parsed"]
        if (pa.get("nc") or pb.get("nc") or pa.get("unparsed") or pb.get("unparsed") or pa.get("bass") or pb.get("bass")
                or a["name"] == b["name"]):
            continue
        da, db = deg_of(pa["pc"], key), deg_of(pb["pc"], key)
        fa, fb = family(pa.get("quality")), family(pb.get("quality"))
        fa, fb = ("major" if fa == "dom" else fa), ("major" if fb == "dom" else fb)
        for rule in rules:
            if rule["f"] != [da, fa] or rule["t"] != [db, fb]:
                continue
            ins = ins_name(rule["ins"], key)
            if ins in (a["name"], b["name"]):
                continue
            gk = f"{a['name']}>{b['name']}>{ins}"
            g = groups.setdefault(gk, {"from": a["name"], "to": b["name"], "insert": ins, "why": rule["why"], "id": rule["id"],
                                       "legacy": bool(rule.get("legacy")), "pairs": [], "fit": 0})
            g["pairs"].append([_public_occ(a), _public_occ(b)])
            g["fit"] += 1 if _fits(a, rule) else 0
    return list(groups.values())


def suggestions(song: Song, section: int | None = None, diatonic: bool = True) -> dict[str, Any]:
    """Per-chord alternatives + passing-chord groups (+ slash chord types, easier relatives)."""
    key = song["key"]
    occ = occurrences(song)
    if section is not None:
        occ = [o for o in occ if o["section"] == section]
    by_name: dict[str, dict[str, Any]] = {}
    for o in occ:
        e = by_name.get(o["name"])
        if e is None:
            e = by_name[o["name"]] = {"name": o["name"], "count": 0, "alts": alternatives(o["parsed"], key, None, diatonic),
                                      "slash": slash_type(o["parsed"]), "easier": C.easier_relatives(o["name"], key)}
        e["count"] += 1
        for alt in alternatives(o["parsed"], key, o, diatonic):
            if not any(x["name"] == alt["name"] for x in e["alts"]):
                e["alts"].append(dict(alt, contextual=True))
    return {"key": key["name"], "chords": list(by_name.values()), "passing": passing_groups(song, occ),
            "progressions": progressions()}


# ---------------------------------------------------------------- slash chords (F-d3)

def slash_type(parsed: T.Chord | None) -> dict[str, Any] | None:
    if not parsed or not parsed.get("bass") or parsed.get("bassPc") is None or parsed.get("pc") is None:
        return None
    tones = T.chord_tones(parsed) or {"pcs": []}
    iv = (parsed["bassPc"] - parsed["pc"]) % 12
    if parsed["bassPc"] in tones["pcs"]:
        typ = "inversion"
    elif iv == 2:
        typ = "iv_v"
    else:
        typ = "added"
    rule = next((r for r in alt_rules("slash_type") if r["type"] == typ), {})
    tone = table("tone_names").get("names", {}).get(str(iv), "")
    why = (rule.get("why") or "").replace("{Y}", parsed["bass"]).replace("{tone}", tone)
    return {"type": typ, "why": why}


# ---------------------------------------------------------------- text edits

def _esc(s: str) -> str:
    return re.escape(s)


def is_content_line(line: str) -> bool:
    """Lines whose ``[...]`` are chords: not header / comment / section-header lines."""
    if is_section_header(line):
        return False
    return not re.match(r"^\s*(#|[a-zA-Z]+\s*:)", line) or bool(re.match(r"^\s*(v[2-9]|rh|lh|bass|tab)\s*:", line))


def replace_chord(text: str, frm: str, to: str, all_: bool = True) -> dict[str, Any]:
    """Replace ``[frm]`` -> ``[to]`` in chord tokens of content lines (skips header, comments, lyrics)."""
    lines = text.split("\n")
    pat = re.compile(r"\[\s*(\(?)\s*" + _esc(frm) + r"\s*(\)?)\s*\]")
    n = 0
    for i, ln in enumerate(lines):
        if not is_content_line(ln) or re.match(r"^\s*(w\d*|v[2-9]w|wt)\s*:", ln):
            continue

        def rep(m: re.Match[str]) -> str:
            nonlocal n
            if not all_ and n:
                return m.group(0)
            n += 1
            return f"[({to})]" if m.group(1) and m.group(2) else f"[{to}]"

        body, com = _split_trailing_comment(ln)
        lines[i] = pat.sub(rep, body) + com
        if not all_ and n:
            break
    return {"text": "\n".join(lines), "n": n}


def _split_trailing_comment(ln: str) -> tuple[str, str]:
    m = re.search(r"(^|\s)#(?=\s|\?|$)", ln)
    if not m:
        return ln, ""
    at = m.start() + len(m.group(1))
    return ln[:at], ln[at:]


def _note_ticks(v: str) -> float:
    us = v.count("_")
    dots = v.count(".")
    d = Q / (2 ** us)
    return d * 1.5 if dots else d


def insert_passing(lines: list[str], a: dict[str, Any], b: dict[str, Any], ins: str) -> bool:
    """Insert ``[ins]`` half-way through chord a's span (port of subst.js insertPassing)."""
    row = lines[a["src"]] if 0 <= a["src"] < len(lines) else None
    if row is None:
        return False
    if a["kind"] == "chordlyric":
        ms = list(re.finditer(r"\[[^\]]*\]", row))
        if a["k"] >= len(ms):
            return False
        pos = ms[a["k"]].end()
        end = ms[a["k"] + 1].start() if a["k"] + 1 < len(ms) else len(row)
        body, _c = _split_trailing_comment(row[pos:end])
        seg = body.rstrip()
        if len(seg) < 2:
            return False
        cut = pos + len(seg[: math.ceil(len(seg) / 2)])
        lines[a["src"]] = row[:cut] + "[" + ins + "]" + row[cut:]
        return True
    body, _c = _split_trailing_comment(row)
    toks = tokenize_melody(body)
    chord_toks = [t for t in toks if t["t"] == "chord"]
    if a["k"] >= len(chord_toks):
        return False
    ca = chord_toks[a["k"]]
    cb = chord_toks[b["k"]] if b["src"] == a["src"] and b["k"] < len(chord_toks) else None
    ia = toks.index(ca)
    m_start = next((i + 1 for i in range(ia - 1, -1, -1) if toks[i]["t"] == "bar"), 0)
    m_end = next((i for i in range(ia + 1, len(toks)) if toks[i]["t"] == "bar"), len(toks))
    notes, tick = [], 0.0
    for t in toks[m_start:m_end]:
        if t["t"] != "raw" or not is_note_token(t["v"]):
            continue
        d = float(Q) if t["v"].startswith("-") else _note_ticks(t["v"])
        notes.append({"t": t, "tick": tick, "ticks": d})
        tick += d
    after = [n for n in notes if n["t"]["a"] > ca["b"]]
    if not after:
        return False
    a_tick = after[0]["tick"]
    end_tick = tick
    if cb and ca["b"] < cb["a"] <= toks[m_end - 1]["b"] + 1:
        end_tick = next((n["tick"] for n in notes if n["t"]["a"] > cb["a"]), tick)
    if end_tick - a_tick < 72:
        return False
    mid = a_tick + (end_tick - a_tick) / 2
    cands = [n for n in after if mid - 1 <= n["tick"] < end_tick and n["tick"] > a_tick]
    if not cands:
        return False
    target = next((n for n in cands if not n["t"]["v"].startswith("0")), cands[0])
    p = target["t"]["a"]
    lines[a["src"]] = row[:p] + "[" + ins + "] " + row[p:]
    return True


def apply_passing(text: str, group: dict[str, Any]) -> dict[str, Any]:
    lines = text.split("\n")
    n = 0
    pairs = sorted(group["pairs"], key=lambda p: (-p[0]["src"], -p[0]["k"]))
    for a, b in pairs:
        if insert_passing(lines, a, b, group["insert"]):
            n += 1
    return {"text": "\n".join(lines), "n": n}


def section_chords(song: Song, si: int) -> list[dict[str, Any]]:
    if not 0 <= si < len(song["sections"]):
        return []
    return [{"name": o["name"], "src": o["chord_src"]} for o in occurrences(song) if o["section"] == si]


def plan_progression(occs: list[dict[str, Any]], names: list[str]) -> list[dict[str, Any]]:
    """Map occurrences onto ``names`` cyclically; consecutive equal chords keep the same new chord."""
    if not names:
        return [{"occ": o, "name": o["name"]} for o in occs]
    plan: list[dict[str, Any]] = []
    i, prev = 0, None
    for o in occs:
        if prev and prev["name"] == o["name"]:
            plan.append({"occ": o, "name": plan[-1]["name"]})
            continue
        plan.append({"occ": o, "name": names[i % len(names)]})
        i += 1
        prev = o
    return plan


def apply_plan(text: str, plan: list[dict[str, Any]]) -> str:
    lines = text.split("\n")
    todo = [p for p in plan if p["occ"].get("src") and p["name"] != p["occ"]["name"]]
    todo.sort(key=lambda p: (-p["occ"]["src"]["ln"], -p["occ"]["src"]["a"]))
    for p in todo:
        s = p["occ"]["src"]
        ln = lines[s["ln"]]
        opt = re.match(r"^\[\s*\(.*\)\s*\]$", ln[s["a"]:s["b"]])  # keep the optional-chord marker [(G)]
        lines[s["ln"]] = ln[: s["a"]] + ("[(" + p["name"] + ")]" if opt else "[" + p["name"] + "]") + ln[s["b"]:]
    return "\n".join(lines)


def apply_progression(text: str, section: int, spec: str) -> dict[str, Any]:
    song = parse(text)
    prog = next((p for p in progressions() if p["id"] == spec), None)
    names = progression_chords(song["key"], prog["spec"] if prog else spec)
    plan = plan_progression(section_chords(song, section), names)
    return {"text": apply_plan(text, plan), "plan": [{"from": p["occ"]["name"], "to": p["name"]} for p in plan]}


def apply_ops(text: str, ops: list[dict[str, Any]]) -> dict[str, Any]:
    """Apply suggestion ops in order. op = {op:'replace', from, to, all?} | {op:'passing', from, to, insert}
    | {op:'progression', section, spec|id} | {op:'remove', chord}."""
    log: list[dict[str, Any]] = []
    for op in ops or []:
        kind = op.get("op")
        if kind == "replace":
            r = replace_chord(text, op["from"], op["to"], op.get("all", True))
            text = r["text"]
            log.append({"op": kind, "n": r["n"]})
        elif kind == "passing":
            song = parse(text)
            g = next((g for g in passing_groups(song) if g["from"] == op["from"] and g["to"] == op["to"]
                      and g["insert"] == op["insert"]), None)
            r = apply_passing(text, g) if g else {"text": text, "n": 0}
            text = r["text"]
            log.append({"op": kind, "n": r["n"]})
        elif kind == "progression":
            r = apply_progression(text, int(op.get("section", 0)), op.get("spec") or op.get("id") or "")
            text = r["text"]
            log.append({"op": kind, "plan": r["plan"]})
        elif kind == "remove":
            r = remove_chord(text, op["chord"])
            text = r["text"]
            log.append({"op": kind, "n": r["n"]})
        else:
            log.append({"op": kind, "error": "unknown op"})
    return {"text": text, "log": log}


def remove_chord(text: str, name: str) -> dict[str, Any]:
    """Delete ``[name]`` tokens (melody / chord-lyric lines); the previous chord continues."""
    lines = text.split("\n")
    pat = re.compile(r"\[\s*" + _esc(name) + r"\s*\]\s?")
    n = 0
    for i, ln in enumerate(lines):
        if not is_content_line(ln) or re.match(r"^\s*(w\d*|v[2-9]w|wt)\s*:", ln):
            continue
        body, com = _split_trailing_comment(ln)
        new, k = pat.subn("", body)
        n += k
        lines[i] = new + com
    return {"text": "\n".join(lines), "n": n}


# ---------------------------------------------------------------- simplify (F-h1/h2/h3)

def simplify_chord(name: str, key: T.Key, lvl: str = "triad") -> dict[str, Any] | None:
    """One-step simplification -> {name|None (drop), why} or None when nothing to simplify."""
    p = T.parse_chord(name)
    if p.get("nc") or p.get("unparsed") or not p.get("root"):
        return None
    tbl = table("simplify")
    whys = tbl.get("why", {})
    r = p["root"] + p["acc"]
    q = T.normalize_quality(p.get("quality"))
    if p.get("bass"):
        st = slash_type(p) or {"type": "added"}
        rule = (tbl.get("slash") or {}).get(st["type"], "drop_bass")
        if isinstance(rule, dict):
            return {"name": resolve_token(rule.get(lvl, "5"), key), "why": whys.get("slash", "")}
        return {"name": r + (p.get("quality") or ""), "why": whys.get("slash", "")}
    target = (tbl.get("map") or {}).get(q, {}).get(lvl)
    if target is None or target == q:
        return None
    if target == "@third":
        third_major = (p["pc"] + 4) % 12 in scale_pcs(key)
        return {"name": r + ("" if third_major else "m"), "why": whys.get("strip", "").replace("{to}", "三和弦")}
    if target == "@dim":
        deg = str(deg_tonic(p["pc"], key))
        rep = (tbl.get("dim_replace") or {}).get(key["mode"], {}).get(deg)
        if rep:
            return {"name": resolve_token(rep, key, "tonic"), "why": whys.get("dim", "")}
        return {"name": None, "why": whys.get("drop", "")}
    if q in ("7",) and tbl.get("keep_v7") and deg_of(p["pc"], key) == 5:
        return None
    new = r + target
    return {"name": new, "why": whys.get("strip", "").replace("{to}", new)} if new != name else None


def _functional_candidates(name: str, key: T.Key, known: set[str]) -> list[str]:
    p = T.parse_chord(name)
    if not p.get("root"):
        return []
    fmap = table("function_map").get(key["mode"], {})
    d = deg_tonic(p["pc"], key)
    func = fmap.get(str(d))
    if not func:
        return []
    steps = MINOR_STEPS if key["mode"] == "minor" else MAJOR_STEPS
    out = []
    for dd, f in fmap.items():
        if f != func or int(dd) == d:
            continue
        pc = (key["pc"] + steps[int(dd) - 1]) % 12
        out.extend(k for k in known if T.parse_chord(k).get("pc") == pc)
    return out


def _canon(name: str) -> str:
    p = T.parse_chord(name)
    if not p.get("root"):
        return name
    return f"{p['pc']}:{T.normalize_quality(p.get('quality'))}:{p.get('bassPc', '')}"


def simplify(text: str, known: list[str] | None = None, level_: str = "triad", try_capo: bool = True) -> dict[str, Any]:
    """Simplify the song's chords; with ``known`` restrict to the user's chords (research §2.8.3)."""
    song = parse(text)
    key = song["key"]
    names = list(dict.fromkeys(o["name"] for o in occurrences(song)))
    known_set = {k for k in (known or []) if k}
    best = _simplify_plan(names, key, known_set, level_, 0)
    if known_set and try_capo and best["unresolved"]:
        for capo in range(1, int(table("capo").get("max_capo", 7)) + 1):
            cand = _simplify_plan(names, key, known_set, level_, capo)
            if (len(cand["unresolved"]), len(cand["changes"])) < (len(best["unresolved"]), len(best["changes"])):
                best = cand
    out = text
    for ch in best["changes"]:
        if ch.get("capo"):
            continue
        r = replace_chord(out, ch["from"], ch["to"]) if ch["to"] else remove_chord(out, ch["from"])
        out = r["text"]
    if best["capo"]:
        from .serializer import set_header
        out = set_header(out, "capo", str(best["capo"]))
    return {"text": out, "changes": best["changes"], "unresolved": best["unresolved"], "capo": best["capo"]}


def _simplify_plan(names: list[str], key: T.Key, known: set[str], lvl: str, capo: int) -> dict[str, Any]:
    known_c = {_canon(k) for k in known}
    changes, unresolved = [], []
    for n in names:
        shape = C.capo_name(n, capo, key) if capo else n
        res = _resolve_one(shape, T.transpose_key(key, -capo) if capo else key, known, known_c, lvl)
        if res is None:
            unresolved.append(n)
            continue
        if res["to"] != shape or capo:
            to = res["to"]
            if capo and to is not None:
                to = T.transpose_chord_name(to, capo, key, T.transpose_key(key, -capo))
            if to != n:
                changes.append({"from": n, "to": to, "why": res["why"], "shape": res["to"]})
    return {"changes": changes, "unresolved": unresolved, "capo": capo}


def _resolve_one(name: str, key: T.Key, known: set[str], known_c: set[str], lvl: str) -> dict[str, Any] | None:
    """Chain: already known -> simplify steps -> same-function known chord. None = unresolved."""
    if not known:
        s = simplify_chord(name, key, lvl)
        return {"to": s["name"], "why": s["why"]} if s else {"to": name, "why": ""}
    cur, why = name, ""
    for _ in range(4):
        if _canon(cur) in known_c:
            return {"to": cur, "why": why}
        s = simplify_chord(cur, key, lvl)
        if not s:
            break
        if s["name"] is None:
            return {"to": None, "why": s["why"]}
        cur, why = s["name"], s["why"]
    if _canon(cur) in known_c:
        return {"to": cur, "why": why}
    fun = _functional_candidates(cur, key, known)
    if fun:
        tmpl = table("simplify").get("why", {}).get("functional", "")
        return {"to": fun[0], "why": tmpl.replace("{func}", f"{cur}→{fun[0]}")}
    return None


# ---------------------------------------------------------------- analysis (F-i1, F-i3, F-j1, F-j2)

def detect_key(song: Song) -> list[dict[str, Any]]:
    """Score the 24 keys from the chords (research §2.9.1) -> top 3 [{key, score, confidence}]."""
    cfg = table("key_detect")
    fit, bonus = cfg.get("fit", {}), cfg.get("bonus", {})
    occ = [o for o in occurrences(song) if o["parsed"].get("root")]
    if not occ:
        return []
    results = []
    for tonic in range(12):
        for mode in ("major", "minor"):
            # conventional (flat-aware) names: Bb, Ebm … not A#, D#m
            key = T.transpose_key(T.parse_key("Cm" if mode == "minor" else "C"), tonic)
            sc, wsum = 0.0, 0.0
            vi = vm = 0.0
            for i, o in enumerate(occ):
                w = max(1.0, (o.get("span") or Q) / Q) if o["kind"] == "melody" else 1.0
                sc += w * _fit_score(o["parsed"], key, fit)
                wsum += w
                nxt = occ[i + 1]["parsed"] if i + 1 < len(occ) else None
                if nxt and (o["parsed"]["pc"] - key["pc"]) % 12 == 7 and nxt["pc"] == key["pc"]:
                    vi = min(bonus.get("v_i_cap", 0.3), vi + bonus.get("v_i", 0.05))
                if mode == "minor" and (o["parsed"]["pc"] - key["pc"]) % 12 == 7 and family(o["parsed"].get("quality")) in ("major", "dom"):
                    vm = min(bonus.get("minor_V_cap", 0.2), vm + bonus.get("minor_V", 0.05))
            sc = sc / wsum + vi + vm
            if _is_tonic(occ[0]["parsed"], key):
                sc += bonus.get("first_tonic", 0.15)
            if _is_tonic(occ[-1]["parsed"], key):
                sc += bonus.get("last_tonic", 0.25)
            results.append({"key": key["name"], "pc": key["pc"], "mode": key["mode"], "score": round(sc, 4)})
    temp = cfg.get("softmax_temp", 8)
    mx = max(r["score"] for r in results)
    z = sum(math.exp((r["score"] - mx) * temp) for r in results)
    for r in results:
        r["confidence"] = round(math.exp((r["score"] - mx) * temp) / z, 4)
    results.sort(key=lambda r: -r["score"])
    return results[:3]


def _is_tonic(p: T.Chord, key: T.Key) -> bool:
    fam = family(p.get("quality"))
    return p["pc"] == key["pc"] and ((fam == "minor") == (key["mode"] == "minor"))


def _diatonic_triads(key: T.Key) -> dict[int, str]:
    """pc -> family of the diatonic triads of the key (major or natural minor)."""
    steps = MINOR_STEPS if key["mode"] == "minor" else MAJOR_STEPS
    pcs = [(key["pc"] + s) % 12 for s in steps]
    out = {}
    for i, pc in enumerate(pcs):
        third = (pcs[(i + 2) % 7] - pc) % 12
        fifth = (pcs[(i + 4) % 7] - pc) % 12
        out[pc] = "dim" if fifth == 6 else ("major" if third == 4 else "minor")
    return out


def _fit_score(p: T.Chord, key: T.Key, fit: dict[str, float]) -> float:
    tri = _diatonic_triads(key)
    fam = family(p.get("quality"))
    base_fam = "major" if fam == "dom" else fam
    if p["pc"] in tri and tri[p["pc"]] == base_fam:
        tones = T.chord_tones(p) or {"pcs": []}
        return fit.get("diatonic", 1.0) if set(tones["pcs"]) <= scale_pcs(key) else fit.get("diatonic_ext_out", 0.8)
    iv = (p["pc"] - key["pc"]) % 12
    if key["mode"] == "major" and base_fam == "major" and iv in (2, 4, 9, 11):
        return fit.get("common_chromatic", 0.6)  # secondary dominants
    if key["mode"] == "major" and ((iv == 5 and fam == "minor") or (iv in (8, 10) and base_fam == "major")):
        return fit.get("common_chromatic", 0.6)  # borrowed iv, bVI, bVII
    if key["mode"] == "minor" and iv == 7 and base_fam == "major":
        return fit.get("common_chromatic", 0.6)  # harmonic-minor V
    return fit.get("other", -0.5)


def chord_function(p: T.Chord, key: T.Key) -> str:
    tri = _diatonic_triads(key)
    fam = family(p.get("quality"))
    if p["pc"] not in tri or tri[p["pc"]] != ("major" if fam == "dom" else fam):
        return "chromatic"
    return table("function_map").get(key["mode"], {}).get(str(deg_tonic(p["pc"], key)), "chromatic")


def numeral_jianpu(p: T.Chord, key: T.Key) -> str:
    """Relative-major numbers (Taiwanese jianpu convention): Am F C G in Am -> 6m 4 1 5."""
    rel = T.parse_key(key["relMajor"]["tonic"])
    return T.chord_to_numeral(p, rel, "nashville")


def _label(p: T.Chord, nxt: T.Chord | None, key: T.Key) -> str | None:
    func = chord_function(p, key)
    fam = family(p.get("quality"))
    if func != "chromatic":
        return None
    if fam in ("major", "dom") and nxt and nxt.get("pc") is not None and (p["pc"] - nxt["pc"]) % 12 == 7:
        return "V/" + T.chord_to_numeral(dict(nxt, bass=None, alt=None), key)
    if fam == "dim" and nxt and nxt.get("pc") is not None and (nxt["pc"] - p["pc"]) % 12 == 1:
        return "passing°"
    other = T.parse_key(T.pc_to_name(key["pc"]) + ("" if key["mode"] == "minor" else "m"))
    tri = _diatonic_triads(other)
    if p["pc"] in tri and tri[p["pc"]] == ("major" if fam == "dom" else fam):
        return "borrowed"
    return None


def analyze(song: Song) -> dict[str, Any]:
    """Numerals (roman / nashville / jianpu), function (T/S/D), labels, key detection, melody clashes."""
    key = song["key"]
    labels = table("function_map").get("labels", {})
    occ = occurrences(song)
    rows = []
    for o in occ:
        p = o["parsed"]
        if not p.get("root"):
            rows.append({"name": o["name"], "section": o["section"], "line": o["src"] + 1, "unparsed": bool(p.get("unparsed"))})
            continue
        func = chord_function(p, key)
        rows.append({"name": o["name"], "section": o["section"], "line": o["src"] + 1,
                     "roman": T.chord_to_numeral(p, key), "nashville": T.chord_to_numeral(p, key, "nashville"),
                     "jianpu": numeral_jianpu(p, key), "function": func, "function_label": labels.get(func, ""),
                     "label": _label(p, o.get("next"), key)})
    detected = detect_key(song)
    cfg = table("key_detect")
    note = None
    def same(d: dict[str, Any]) -> bool:  # compare by pitch class + mode (Bb == A#)
        return d["pc"] == key["pc"] and d["mode"] == key["mode"]

    if detected and not same(detected[0]):
        mine = next((d for d in detected if same(d)), None)
        if mine is None or detected[0]["score"] - mine["score"] > cfg.get("warn_margin", 0.15):
            note = f"和弦看起來比較像 {detected[0]['key']} 調（key: 寫的是 {key['name']}）"
    return {"key": key["name"], "chords": rows, "detected_keys": detected, "key_note": note, "clashes": clashes(song)}


def _beat_weight(tick: float, time: dict[str, int], bw: dict[str, float]) -> float:
    beat = Q * 4 / time["den"] if time["den"] != 8 else Q * 1.5
    if tick == 0:
        return bw.get("downbeat", 1.0)
    if time["num"] == 4 and time["den"] == 4 and tick == 2 * Q:
        return bw.get("mid_bar", 0.8)
    if tick % beat == 0:
        return bw.get("beat", 0.6)
    return bw.get("offbeat", 0.3)


def _severity(iv: int, fam_tbl: dict[str, list[int]], sev: dict[str, float]) -> tuple[str, float]:
    for cls in ("chord", "tension", "mild", "avoid"):
        if iv in fam_tbl.get(cls, []):
            return cls, sev.get(cls, 0)
    return "mild", sev.get("mild", 0.4)


def _clash_family(p: T.Chord) -> str:
    q = T.normalize_quality(p.get("quality"))
    if q in ("sus4", "7sus4", "9sus4"):
        return "sus4"
    if q == "sus2":
        return "sus2"
    return family(q)


def clashes(song: Song) -> list[dict[str, Any]]:
    """Chord vs melody clash check (research §2.9.3); only lines with a real melody."""
    cfg = table("clash")
    if not cfg:
        return []
    key = song["key"]
    out = []
    for si, sec in enumerate(song["sections"]):
        for line in sec["lines"]:
            if line["type"] != "melody" or line.get("standalone"):
                continue
            for mi, m in enumerate(line["measures"]):
                out.extend(_measure_clashes(m, mi, line, si, key, cfg, song["time"]))
    return out


def _measure_clashes(m: dict[str, Any], mi: int, line: dict[str, Any], si: int, key: T.Key, cfg: dict[str, Any],
                     time: dict[str, int]) -> list[dict[str, Any]]:
    out = []
    chords = [c for c in m["chords"] if not c.get("atEnd") and c["parsed"].get("root")]
    notes = [n for n in m["notes"] if n["kind"] == "note"]
    for ci, c in enumerate(chords):
        end = chords[ci + 1]["tick"] if ci + 1 < len(chords) else m["ticks"]
        p = c["parsed"]
        fam_tbl = cfg["families"].get(_clash_family(p), cfg["families"]["major"])
        total, worst = 0.0, None
        for n in notes:
            if not c["tick"] <= n["tick"] < end:
                continue
            pc = (key["relMajor"]["pc"] + MAJOR_STEPS[n["degree"] - 1] + T.acc_value(n.get("acc"))) % 12
            iv = (pc - p["pc"]) % 12
            cls, sv = _severity(iv, fam_tbl, cfg.get("severity", {}))
            if sv <= 0:
                continue
            w = min(cfg.get("dur_cap", 2), n["ticks"] / Q) * _beat_weight(n["tick"], m.get("time") or time, cfg.get("beat_weight", {}))
            if n["ticks"] <= Q / 2 and cls != "avoid":
                w *= cfg.get("nct_factor", 0.2)
            total += sv * w
            strong = n["tick"] == 0 or (n["tick"] % Q == 0 and n["ticks"] >= Q)
            if cls == "avoid" and (worst is None or n["ticks"] > worst[1]["ticks"]):
                worst = (iv, n, strong)
        flag = total >= cfg.get("flag_sum", 1.0) or (worst is not None and worst[2] and worst[1]["ticks"] >= Q)
        if flag and worst:
            fix_q = cfg.get("fix_quality", {}).get(str(worst[0]))
            fix = (p["root"] + p["acc"] + fix_q) if fix_q else None
            out.append({"section": si, "line": line["src"] + 1, "measure": mi + 1, "chord": c["name"],
                        "note": worst[1]["degree"], "interval": worst[0], "score": round(total, 2), "fix": fix,
                        "src": worst[1].get("src")})
    return out
