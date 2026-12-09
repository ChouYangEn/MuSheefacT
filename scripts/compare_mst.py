"""Score a transcription against a reference .mst: notes, durations, lyrics, chords (and chord landing points).

    python scripts/compare_mst.py REFERENCE.mst TRANSCRIBED.mst [--json]

Line breaks may differ: melody measures are compared as one sequence (difflib alignment), chord-lyric lines as
(chord, character offset in the lyric text). Used to measure how well an image→MST transcription did.
"""
from __future__ import annotations

import difflib
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mst import theory as T  # noqa: E402
from mst.parser import parse  # noqa: E402


def _chord(name: str) -> str:
    p = T.parse_chord(name)
    return name if p.get("unparsed") else T.chord_to_string(p)


def _pitch(n: dict[str, Any]) -> str:
    if n["kind"] != "note":
        return n["kind"]
    return f"{n.get('acc', '')}{n['degree']}{'+' * max(0, n.get('oct', 0))}{'-' * max(0, -n.get('oct', 0))}"


def _measures(song: dict[str, Any]) -> list[dict[str, Any]]:
    out = []
    for sec in song["sections"]:
        for ln in sec["lines"]:
            if ln["type"] != "melody":
                continue
            for m in ln.get("measures") or []:
                notes = [n for n in m.get("notes") or [] if not n.get("grace")]
                out.append({
                    "notes": [(_pitch(n), round(n.get("ticks") or 0, 2)) for n in notes],
                    "chords": [(_chord(c["name"]), round(c.get("tick", 0), 1)) for c in m.get("chords") or []],
                    "syl": [((n.get("lyric") or [None])[0] or {}).get("text", "") for n in notes
                            if n["kind"] == "note" and not n.get("tiedFrom") and not n.get("slurCont")],
                    "ticks": m.get("ticks"),
                })
    return out


def _chordlyric(song: dict[str, Any]) -> tuple[str, list[tuple[str, int]]]:
    text, chords = "", []
    for sec in song["sections"]:
        for ln in sec["lines"]:
            if ln["type"] != "chordlyric":
                continue
            for s in ln.get("segments") or []:
                if s.get("chord"):
                    chords.append((_chord(s["chord"]), len(text)))
                text += "".join(ch for ch in s.get("text", "") if not ch.isspace())
    return text, chords


def _ratio(a: list, b: list) -> tuple[int, int]:
    """(matched, reference length) via difflib alignment."""
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    return sum(bl.size for bl in sm.get_matching_blocks()), len(a)


def compare(ref_text: str, got_text: str) -> dict[str, Any]:
    ref, got = parse(ref_text), parse(got_text)
    rm, gm = _measures(ref), _measures(got)
    res: dict[str, Any] = {
        "key": [ref["key"]["name"], got["key"]["name"]],
        "time": [f"{ref['time']['num']}/{ref['time']['den']}", f"{got['time']['num']}/{got['time']['den']}"],
        "measures": [len(rm), len(gm)],
    }
    if rm:
        sig = lambda m: json.dumps([m["notes"], m["chords"], m["syl"]], ensure_ascii=False)  # noqa: E731
        res["measures_exact"] = _ratio([sig(m) for m in rm], [sig(m) for m in gm])
        res["pitch_seq"] = _ratio([p for m in rm for p, _ in m["notes"]], [p for m in gm for p, _ in m["notes"]])
        res["note_seq"] = _ratio([x for m in rm for x in m["notes"]], [x for m in gm for x in m["notes"]])
        res["lyrics"] = _ratio([s for m in rm for s in m["syl"]], [s for m in gm for s in m["syl"]])
        # chord with its landing point: (measure index after alignment is unknown) -> use (name, tick, syllable)
        def chord_pts(ms):
            out = []
            for m in ms:
                for name, tick in m["chords"]:
                    out.append((name, tick))
            return out
        res["chords"] = _ratio([c for c, _ in chord_pts(rm)], [c for c, _ in chord_pts(gm)])
        res["chords_with_beat"] = _ratio(chord_pts(rm), chord_pts(gm))
        # per-measure diff list (aligned by measure signature) for humans
        diffs = []
        sm = difflib.SequenceMatcher(None, [sig(m) for m in rm], [sig(m) for m in gm], autojunk=False)
        for op, i1, i2, j1, j2 in sm.get_opcodes():
            if op == "equal":
                continue
            for k in range(max(i2 - i1, j2 - j1)):
                a = rm[i1 + k] if i1 + k < i2 else None
                b = gm[j1 + k] if j1 + k < j2 else None
                diffs.append({"ref_measure": i1 + k + 1 if a else None, "ref": a, "got": b})
        res["diffs"] = diffs
    rt, rc = _chordlyric(ref)
    gt, gc = _chordlyric(got)
    if rc or rt:
        res["cl_text"] = _ratio(list(rt), list(gt))
        res["cl_chords"] = _ratio([c for c, _ in rc], [c for c, _ in gc])
        # landing point = the lyric character right after the chord (robust to small text differences)
        land = lambda t, cs: [(c, t[i:i + 2]) for c, i in cs]  # noqa: E731
        res["cl_chords_with_word"] = _ratio(land(rt, rc), land(gt, gc))
        res["cl_text_ref"], res["cl_text_got"] = rt, gt
    return res


def _pct(x: tuple[int, int]) -> str:
    m, n = x
    return f"{m}/{n} ({100 * m / n:.1f}%)" if n else "-"


def main() -> None:
    args = [a for a in sys.argv[1:] if a != "--json"]
    if len(args) != 2:
        sys.exit(__doc__)
    res = compare(Path(args[0]).read_text(encoding="utf-8"), Path(args[1]).read_text(encoding="utf-8"))
    if "--json" in sys.argv:
        print(json.dumps(res, ensure_ascii=False, indent=1))
        return
    print(f"key {res['key'][0]} vs {res['key'][1]} | time {res['time'][0]} vs {res['time'][1]} | 小節 {res['measures'][0]} vs {res['measures'][1]}")
    for k, label in (("measures_exact", "整小節完全正確"), ("pitch_seq", "音高"), ("note_seq", "音高+時值"), ("lyrics", "歌詞字"),
                     ("chords", "和弦"), ("chords_with_beat", "和弦+落點"), ("cl_text", "和弦譜歌詞字"), ("cl_chords", "和弦譜和弦"),
                     ("cl_chords_with_word", "和弦譜和弦+落在哪個字")):
        if k in res:
            print(f"  {label:<14} {_pct(res[k])}")
    for d in res.get("diffs", [])[:40]:
        print(f"  ✗ 參考第 {d['ref_measure']} 小節\n     ref {d['ref'] and (d['ref']['notes'], d['ref']['chords'], d['ref']['syl'])}"
              f"\n     got {d['got'] and (d['got']['notes'], d['got']['chords'], d['got']['syl'])}")


if __name__ == "__main__":
    main()
