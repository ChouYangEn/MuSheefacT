"""Write tests/fixtures/<example>.expected.json (Python parser output) for the JS parity tests.

Usage:  .venv/Scripts/python scripts/make_fixtures.py
Sources: tests/fixtures/songs/*.mst (original test songs) and tests/fixtures/*.mst (v2 feature fixtures).
The JS side (tests/js/run.js) parses the same files and compares against these.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from mst import config  # noqa: E402
from mst.parser import parse  # noqa: E402


def main() -> int:
    out_dir = config.path("fixtures")
    out_dir.mkdir(parents=True, exist_ok=True)
    sources = sorted(out_dir.joinpath("songs").glob("*.mst")) + sorted(out_dir.glob("*.mst"))
    for src in sources:
        song = parse(src.read_text(encoding="utf-8"))
        dest = out_dir / f"{src.stem}.expected.json"
        dest.write_text(json.dumps(song, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
        print(f"{dest.relative_to(config.ROOT)}  warnings={len(song['warnings'])} notes={song['notesCount']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
