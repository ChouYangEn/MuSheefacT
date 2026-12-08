"""Write tests/fixtures/<example>.expected.json (Python parser output) for the JS parity tests.

Usage:  .venv/Scripts/python scripts/make_fixtures.py
The JS side (tests/js) parses the same data/examples/*.mst and compares against these files.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from mst import config, datafiles  # noqa: E402
from mst.parser import parse  # noqa: E402


def main() -> int:
    out_dir = config.path("fixtures")
    out_dir.mkdir(parents=True, exist_ok=True)
    sources = sorted(datafiles.data_dir().joinpath("examples").glob("*.mst")) + sorted(out_dir.glob("*.mst"))
    for src in sources:
        song = parse(src.read_text(encoding="utf-8"))
        dest = out_dir / f"{src.stem}.expected.json"
        dest.write_text(json.dumps(song, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
        print(f"{dest.relative_to(config.ROOT)}  warnings={len(song['warnings'])} notes={song['notesCount']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
