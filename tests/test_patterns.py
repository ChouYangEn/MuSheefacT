from mst import patterns as PT
from mst.parser import parse

T44 = {"num": 4, "den": 4}


def test_parse_pattern_infers_spb():
    assert PT.parse_pattern("T1213121", T44)["spb"] == 2
    assert PT.parse_pattern("T121t121T121t121", T44)["spb"] == 4
    assert PT.parse_pattern("T12312", {"num": 6, "den": 8})["spb"] == 1
    assert PT.step_ticks({"spb": 1}, {"num": 6, "den": 8}) == 24


def test_slice_restarts_at_T_on_chord_change():
    # T1213121 over a bar with chords at beat 1 and beat 3 -> T121 | T121
    steps = PT.arp_bar_steps("T1213121", [96], 192, T44)
    assert "".join(s["tok"] for s in steps) == "T121T121"
    assert [s["seg"] for s in steps] == [0] * 4 + [1] * 4
    # 1.5 beats -> T12, then 2.5 beats -> T1213
    steps = PT.arp_bar_steps("T1213121", [72], 192, T44)
    assert "".join(s["tok"] for s in steps) == "T12T1213"
    # single chord -> whole pattern
    assert "".join(s["tok"] for s in PT.arp_bar_steps("T1213121", [], 192, T44)) == "T1213121"


def test_slice_for_chord_over_song_changes():
    song = parse("key: D\n[V]\n| [Bm7] 1 1_ [A/C#] 2. 5,_ 4_~ |")
    m = song["sections"][0]["lines"][0]["measures"][0]
    ticks = [c["tick"] for c in m["chords"]]
    assert ticks == [0, 72]
    toks = [s["tok"] for s in PT.arp_bar_steps("T1213121", ticks, m["ticks"], T44)]
    assert "".join(toks) == "T12T1213"


def test_fits_and_lists():
    assert PT.fits({"meter": "6/8"}, {"num": 6, "den": 8})
    assert not PT.fits({"meter": "4/4"}, {"num": 3, "den": 4})
    lst = PT.list_patterns({"num": 3, "den": 4})
    assert lst["strums"] and all(p["meter"] == "3/4" for p in lst["strums"])
    assert PT.strum_by_id("frb")["s"] == "B-DU-UDU"
