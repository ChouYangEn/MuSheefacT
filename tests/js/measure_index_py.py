"""Print the Python side of the 排版方案 helpers (for tests/js/layouts.js): per file, mst.songpkg.measure_index as
[[ln, mi], ...] and the sha256 of the file's text. Usage: python tests/js/measure_index_py.py FILE..."""
import json
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')))
from mst.parser import parse  # noqa: E402
from mst.songpkg import measure_index, sha256  # noqa: E402

out = {}
for p in sys.argv[1:]:
    with open(p, encoding='utf-8', newline='') as f:
        text = f.read()
    out[p] = {'index': [[x['ln'], x['mi']] for x in measure_index(parse(text))], 'sha': sha256(text.encode('utf-8'))}
sys.stdout.write(json.dumps(out))
