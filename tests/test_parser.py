import json

import jsonschema
import pytest

from conftest import EXAMPLES, ROOT, example_text, fixture_text
from mst.parser import parse, split_lyrics, transpose_text
from mst.serializer import fmt, normalize_ws, roundtrip, serialize, upgrade_v1_to_v2

# expected parse counts of the four original test songs (tests/fixtures/songs); the JS parser is checked
# against the same files by tests/js/run.js
JS_REFERENCE = {
    "morning-path-staff": {"warnings": 0, "notes": 102, "issues": 0},
    "little-river-jianpu": {"warnings": 2, "notes": 137, "issues": 1},
    "vineyard-guitar": {"warnings": 0, "notes": 0, "issues": 1},
    "counting-stars": {"warnings": 0, "notes": 69, "issues": 1},
}


def _schema():
    return json.loads((ROOT / "schemas" / "song.schema.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("name", EXAMPLES)
def test_example_matches_js_reference(name):
    song = parse(example_text(name))
    ref = JS_REFERENCE[name]
    assert len(song["warnings"]) == ref["warnings"]
    assert song["notesCount"] == ref["notes"]
    assert len(song["issues"]) == ref["issues"]


@pytest.mark.parametrize("name", EXAMPLES + ["v2-full"])
def test_roundtrip_byte_stable(name):
    text = example_text(name) if name in EXAMPLES else fixture_text("v2-full.mst")
    out = roundtrip(text)
    assert normalize_ws(out) == normalize_ws(text)
    # parse -> serialize -> parse is equivalent
    assert parse(out)["notesCount"] == parse(text)["notesCount"]


@pytest.mark.parametrize("name", EXAMPLES + ["v2-full"])
def test_schema_valid(name):
    text = example_text(name) if name in EXAMPLES else fixture_text("v2-full.mst")
    song = json.loads(json.dumps(parse(text)))
    jsonschema.Draft202012Validator(_schema()).validate(song)


@pytest.mark.parametrize("name", EXAMPLES)
def test_fixture_up_to_date(name):
    expected = json.loads(fixture_text(f"{name}.expected.json"))
    assert json.loads(json.dumps(parse(example_text(name)), sort_keys=True)) == expected


def test_ticks_and_measures():
    song = parse(example_text("morning-path-staff"))
    verse = song["sections"][0]["lines"][0]
    assert [m["ticks"] for m in verse["measures"]] == [48, 192, 192, 192, 192]  # pickup bar first
    first = verse["measures"][0]["notes"][0]
    assert first["src"]["ln"] == 10 and first["degree"] == 5 and first["oct"] == -1 and first["ticks"] == 24
    chorus = song["sections"][1]["lines"][0]
    assert [m["ticks"] for m in chorus["measures"]] == [192, 192, 192, 192]
    assert chorus["measures"][0]["barStart"] == "|:"
    dotted = chorus["measures"][0]["notes"][2]
    assert dotted["ticks"] == 12 and dotted["src"]["ln"] == 19


def test_src_on_every_token():
    song = parse(example_text("counting-stars"))
    for sec in song["sections"]:
        for line in sec["lines"]:
            for m in line["measures"]:
                for n in m["notes"]:
                    assert {"ln", "a", "b"} <= set(n["src"])
                for c in m["chords"]:
                    assert {"ln", "a", "b"} <= set(c["src"])


def test_bad_input_never_raises():
    song = parse("title: x\n| 1 2 zz 3 { 4 |\n[Broken\nw: a b c d e f g\n<<<\n| [ 1 2")
    assert song["warnings"]
    assert parse("")["sections"] == []
    assert parse(None)["notesCount"] == 0  # type: ignore[arg-type]


def test_v2_features():
    song = parse(fixture_text("v2-full.mst"))
    assert song["format"] == 2
    secs = {s["name"]: s for s in song["sections"]}
    assert secs["Chorus"]["attrs"] == {"tempo": 78} and secs["Chorus"]["repeat"] == 2
    bridge = secs["Bridge"]["lines"]
    assert bridge[0]["voices"]["v2"]["measures"]
    assert bridge[0]["tab"]["measures"][0]["notes"][0]["strings"] == [{"string": 6, "fret": 3}]
    assert bridge[1] == {"type": "ref", "section": "Chorus", "repeat": 2, "src": bridge[1]["src"]}
    verse = secs["Verse"]["lines"][0]
    assert verse["translations"][0]["text"].startswith("Morning wind")
    assert verse["origin"] == {"image": 1, "line": 2}
    assert verse["lh"]["measures"][0]["notes"][0]["oct"] == -2
    coda = secs["Coda"]
    m0 = coda["lines"][0]["measures"][0]
    assert m0["chords"][0]["optional"] is True
    assert [p["degree"] for p in m0["notes"][0]["stacked"]] == [3, 5]
    assert [g["degree"] for g in m0["notes"][2]["grace"]] == [5, 6]
    assert m0["notes"][2]["artic"] == ["staccato"] and m0["notes"][4]["artic"] == ["fermata"]
    dirs = coda["lines"][0]["measures"][1]["directions"]
    assert dirs[0]["kind"] == "dynamic" and dirs[1] == {**dirs[1], "kind": "tempo", "bpm": 80}
    assert coda["lines"][0]["strum"] == "D-DU-UDU" and coda["lines"][1]["type"] == "raw"
    tag = secs["Tag"]["lines"][0]
    assert tag["type"] == "chordlyric" and tag["bars"] is True


def test_lyrics_split_cjk_and_latin():
    syl = split_lyrics("清晨的風吹過， Ho-ly 放+手 =心 - _")
    texts = [s["text"] for s in syl]
    assert texts[:6] == ["清", "晨", "的", "風", "吹", "過，"]
    assert texts[6:8] == ["Ho-", "ly"] and texts[8] == "放手" and syl[9]["force"]


def test_locks_and_uncertain():
    song = parse("[A]\n| 1 2 3 4 | 5 6 7 1' |   # ✓ 2\n| 1 2 3 4 |   # ✓\n# ? doubt\n| 1 1 1 1 |\n")
    l0, l1, l2 = song["sections"][0]["lines"]
    assert l0["measures"][1]["locked"] and not l0["measures"][0].get("locked")
    assert l1["locked"] is True
    assert l2["uncertain"] == "doubt"


def test_transpose_text():
    out = transpose_text(example_text("vineyard-guitar"), 2)
    assert "key: E" in out and "[B/D#]" in out and "[(" not in out
    assert transpose_text("key: C\n| [(G)] 1 |", 2).endswith("[(A)] 1 |")


def test_upgrade_and_fmt():
    t = example_text("vineyard-guitar")
    up = upgrade_v1_to_v2(t)
    assert up.startswith("mst: 2\n") and parse(up)["format"] == 2
    assert upgrade_v1_to_v2(up) == up
    assert normalize_ws(fmt(t)) == normalize_ws(t)


def test_serialize_built_model_without_src():
    song = parse("key: G\n[V]\n| [G] 1 2 3 4 |")
    for n in song["sections"][0]["lines"][0]["measures"][0]["notes"]:
        n.pop("src", None)
    song["sections"][0]["lines"][0]["measures"][0]["chords"][0]["name"] = "C"
    assert "| [C] 1 2 3 4 |" in serialize(song)
