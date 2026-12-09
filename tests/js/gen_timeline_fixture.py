"""Dump the Python playback timeline (mst/timeline.py + the mst/midi.py tempo map) of a few songs to
tests/js/fixtures/timeline/expected.json; tests/js/timeline_parity.js checks practice.js against it.

Regenerate after changing mst/timeline.py:  .venv/Scripts/python tests/js/gen_timeline_fixture.py
(tests/test_timeline_fixture.py fails while the committed file is stale).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from mst import midi as M  # noqa: E402
from mst.parser import parse  # noqa: E402
from mst.timeline import build_timeline  # noqa: E402

OUT = ROOT / "tests" / "js" / "fixtures" / "timeline" / "expected.json"

FILES = ["tests/fixtures/songs/morning-path-staff.mst", "tests/fixtures/songs/vineyard-guitar.mst",
         "tests/fixtures/songs/counting-stars.mst",
         "tests/js/fixtures/v2-features.mst", "tests/fixtures/v2-full.mst"]

INLINE = {
    "pickup-strum": "time: 4/4\ntempo: 80\nstrum: D-DU-UDU\n\n[A]\n| [G] 5_ 6_ | [C] 1 - - - | [G] 5 - - - |\n",
    "third-ending": "tempo: 90\n|: [C] 1 - - - | <1.2.> [F] 2 - - - :| <3.> [G] 3 - - - ||\n",
    "section-x2-voltas": "tempo: 90\n[Chorus x2]\n| [C] 1 - - - | <1.> [F] 2 - - - | <2.> [G] 3 - - - |\n[V]\n| 5 - - - |\n>> Chorus x2\n",
    "ref-keeps-source": "tempo: 60\n[Chorus @strum=DDDD @tempo=100]\n| [G] 1 2 3 4 |\n\n[Verse @strum=UUUU]\n| [C] 1 2 <=72> 3 4 |\n| [F] 1 2 3 4 |\n>> Chorus\n",
    "key-capo-raise": "key: C\ntempo: 80\ncapo: 2\ncapo-mode: raise\n\n[A]\n| [C] 1+3 2 3 4 |\n\n[B @key=E @capo=3]\n| [E] 1 2 3+5 4 |\n",
    "swing": "key: C\ntempo: 100\nswing: 0.67\nstrum: D-DU-UDU\n| [C] 1_ 2_ 3 4_ 5_~ 5_ 6_ |\n\n[B @swing=0.5]\n| [G] 1_ 2_ 3 4 5 |\n",
    "dc-al-coda": "tempo: 80\n| [C] 1 - - - <Segno> | [F] 2 - - - <To Coda> | [G] 3 - - - <D.S. al Coda> | [Am] 4 - - - <Coda> | [C] 5 - - - |]\n",
    "repeat-no-start-bar": "tempo: 80\n[C]\n| [C] 1 - - - | [G] 2 - - - :|\n[V]\n| [F] 5 - - - |\n>> C x2\n",
}


def _r(x: float) -> float:
    return round(float(x), 4)


def timeline_of(text: str) -> dict[str, Any]:
    song = parse(text)
    tl = build_timeline(song)
    M._tempo_changes(song, tl, int(song["meta"].get("tempo") or 80))
    played = [{
        "idx": pm["idx"], "pass": pm["pass"], "si": pm["si"], "start": _r(pm["start"]), "ticks": _r(pm["ticks"]),
        "notes": [[_r(n["tick"]), _r(n["dur"]), [n["midi"]] + list(n.get("stacked") or [])] for n in pm["notes"]],
        "chords": [[_r(c["tick"]), _r(c["dur"]), c["name"], c["carried"]] for c in pm["chords"]],
        "slots": [[_r(s["tick"]), s["tok"], s["chord"], s["kind"]] for s in pm["slots"]],
    } for pm in tl["played"]]
    sections = [{k: s[k] for k in ("si", "name", "from", "to", "startTick", "endTick", "pass", "refSi") if k in s} for s in tl["sections"]]
    tempos: list[list[int]] = []
    for pm in tl["played"]:
        for c in pm["tempo_changes"]:
            if tempos and tempos[-1][0] == c["tick"]:
                tempos[-1][1] = c["bpm"]  # same tick: the later event wins
            else:
                tempos.append([c["tick"], c["bpm"]])
    return {"total": _r(tl["total"]), "played": played, "sections": sections, "tempos": tempos}


def build() -> list[dict[str, Any]]:
    out = []
    for f in FILES:
        text = (ROOT / f).read_text(encoding="utf-8")
        out.append({"name": f, "text": text, "timeline": timeline_of(text)})
    for name, text in INLINE.items():
        out.append({"name": name, "text": text, "timeline": timeline_of(text)})
    return out


def dumps(data: list[dict[str, Any]]) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"


if __name__ == "__main__":
    OUT.write_text(dumps(build()), encoding="utf-8", newline="\n")
    print(f"wrote {OUT.relative_to(ROOT)}")
