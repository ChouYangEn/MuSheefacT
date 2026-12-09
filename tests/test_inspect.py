"""mst inspect: the proof-reading report used by the mst-ocr skill."""
from conftest import example_text
from mst.inspect import human, inspect_text


def test_examples_have_no_beat_or_lyric_problems():
    for name in ("morning-path-staff", "counting-stars"):
        t = inspect_text(example_text(name))["totals"]
        assert t["beat_problems"] == 0 and t["lyric_extra"] == 0 and t["lyric_gaps"] == 0, name


def test_printed_beat_errors_are_reported_not_hidden():
    """little-river-jianpu keeps a 'misprint' (3.5-beat bars, marked '# ?'): inspect must still show them."""
    rep = inspect_text(example_text("little-river-jianpu"))
    assert rep["totals"]["beat_problems"] == 2 and rep["uncertain"] >= 1


def test_pairs_notes_with_syllables_and_places_chords():
    rep = inspect_text("key: D\ntime: 4/4\n[V]\n| [D] 3 3_ [A/C#] 2. 1_ 6,_~ | [Bm] 6,_ 5,_~ 5, - 0_ 1_ |\nw: 清晨的風吹， 過窗\n")
    m1 = rep["lines"][0]["measures"][0]
    assert m1["beat_state"] == "ok"
    pairs = [(it["tok"], it["syl"][0]) for it in m1["items"] if "tok" in it]
    assert pairs == [("3", "清"), ("3_", "晨"), ("2.", "的"), ("1_", "風"), ("6,_~", "吹，")]
    chords = [(it["chord"], it["beat"]) for it in m1["items"] if "chord" in it]
    assert chords == [("D", "1"), ("A/C#", "2.5")]
    assert rep["lines"][0]["verses"][0] == {"line": 5, "slots": 7, "filled": 7, "extra": 0, "extra_text": ""}


def test_flags_wrong_beats_missing_and_extra_lyrics():
    rep = inspect_text("key: C\n| 1 2 3 4 | 5 6 7 | 1 2 3 4 |\nw: 一二三四五六七八\n| 1 2 3 4 | 1 - - - |\nw: 一二三\n")
    a, b = rep["lines"]
    assert [m["beat_state"] for m in a["measures"]] == ["ok", "short", "ok"]
    assert a["verses"][0]["filled"] == 8 and a["verses"][0]["extra"] == 0
    assert b["verses"][0]["filled"] == 3 and b["verses"][0]["slots"] == 5
    assert rep["totals"]["beat_problems"] == 1 and rep["totals"]["lyric_gaps"] == 2
    txt = human(rep)
    assert "✗拍數不足" in txt and "∅" in txt


def test_instrumental_line_has_no_syllable_column_and_chordlyric_listed():
    rep = inspect_text("key: G\n[Intro]\n| [G] 1 2 3 4 |\n[V]\n[G]午後的陽光灑[D]下\n")
    assert all("syl" not in it for it in rep["lines"][0]["measures"][0]["items"])
    assert rep["lines"][1]["type"] == "chordlyric" and rep["totals"]["chords"] == 3


def test_inspect_route_and_manifest():
    from mst.ai.design import manifest
    from mst.server import create_app
    c = create_app().test_client()
    r = c.post("/api/inspect", json={"text": "key: C\n| 1 2 3 4 |\nw: 一二三四\n"})
    assert r.status_code == 200 and r.get_json()["lines"][0]["verses"][0]["filled"] == 4
    assert c.post("/api/inspect", json={"text": 5}).status_code == 400
    assert "mst_inspect" in [t["function"]["name"] for t in manifest("openai")]
