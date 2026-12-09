"""tests/js/fixtures/timeline/expected.json (practice.js parity data) must match the current Python timeline."""
from __future__ import annotations

import importlib.util

from conftest import ROOT


def test_js_timeline_fixture_is_current():
    spec = importlib.util.spec_from_file_location("gen_timeline_fixture", ROOT / "tests" / "js" / "gen_timeline_fixture.py")
    gen = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gen)
    current = gen.OUT.read_text(encoding="utf-8")
    assert current == gen.dumps(gen.build()), "stale: run .venv/Scripts/python tests/js/gen_timeline_fixture.py"
