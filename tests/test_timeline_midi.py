import struct

from conftest import example_text
from mst.midi import song_to_midi, vlq
from mst.parser import parse
from mst.timeline import build_timeline, collect_measures, expand_repeats


def test_repeat_with_voltas():
    text = "time: 4/4\n[A]\n|: 1 1 1 1 | 2 2 2 2 | <1.> 3 3 3 3 :| <2.> 4 4 4 4 |]\n"
    song = parse(text)
    order = [o["idx"] for o in expand_repeats(collect_measures(song))]
    assert order == [0, 1, 2, 0, 1, 3]
    tl = build_timeline(song)
    assert tl["total"] == 6 * 192


def test_example_bridge_voltas():
    # Bridge: |: m13 m14 m15 <1.> m16 :| <2.> m17 ||
    song = parse(example_text("morning-path-staff"))
    tl = build_timeline(song)
    played = [(p["idx"], p["pass"]) for p in tl["played"]]
    assert played[-8:] == [(13, 1), (14, 1), (15, 1), (16, 1), (13, 2), (14, 2), (15, 2), (17, 2)]
    assert (16, 2) not in played


def test_ref_and_dc_fine():
    text = "[A]\n| 1 1 1 1 | 2 2 2 2 <Fine> |\n[B]\n| 3 3 3 3 <D.C. al Fine> |\n>> A\n"
    order = [o["idx"] for o in expand_repeats(collect_measures(parse(text)))]
    assert order[:3] == [0, 1, 2] and order[3:5] == [0, 1]


def test_tie_merging_and_chords():
    tl = build_timeline(parse("[A]\n| [C] 1 - - 1~ | 1 2 3 4 |\n"))
    first = tl["played"][0]["notes"]
    assert first[0]["dur"] == 144 and first[1]["dur"] == 96
    assert tl["played"][1]["chords"][0]["carried"] is True


def test_midi_header_and_tracks():
    data = song_to_midi(parse(example_text("morning-path-staff")))
    assert data[:4] == b"MThd"
    length, fmt, ntracks, ppq = struct.unpack(">IHHH", data[4:14])
    assert (length, fmt, ntracks) == (6, 1, 4) and ppq == 480
    assert data.count(b"MTrk") == 4 and data.rstrip().endswith(b"\xff\x2f\x00")


def test_vlq():
    assert vlq(0) == b"\x00" and vlq(127) == b"\x7f" and vlq(128) == b"\x81\x00" and vlq(0x0FFFFFFF) == b"\xff\xff\xff\x7f"


def test_first_ending_runs_to_its_repeat_bar():
    # <1.> written once on its first measure covers every measure up to :| (the 為着你的榮耀 chorus shape)
    text = "time: 4/4\n[A]\n|: 1 1 1 1 | <1.> 2 2 2 2 | 3 3 3 3 | 4 4 4 4 :| <2.> 5 5 5 5 | <2.> 6 6 6 6 | 7 7 7 7 |]\n"
    song = parse(text)
    ms = song["sections"][0]["lines"][0]["measures"]
    assert [m.get("volta") for m in ms] == [None, "1.", "1.", "1.", "2.", "2.", None]
    assert [bool(m.get("voltaAuto")) for m in ms] == [False, False, True, True, False, False, False]
    assert [bool(m.get("voltaCont")) for m in ms] == [False, False, True, True, False, True, False]
    order = [o["idx"] for o in expand_repeats(collect_measures(song))]
    assert order == [0, 1, 2, 3, 0, 4, 5, 6]


def test_extended_ending_is_not_written_back():
    from mst.serializer import roundtrip
    text = "time: 4/4\n[A]\n|: 1 1 1 1 | <1.> 2 2 2 2 | 3 3 3 3 :| <2.> 5 5 5 5 |]\n"
    out = roundtrip(text)
    assert out.count("<1.>") == 1 and out.count("<2.>") == 1


def test_capo_shape_text_migrates_to_the_one_rule():
    from mst.parser import migrate_capo_text
    old = "key: E\ncapo: 2\ncapo-mode: shape\n| [E] 1 - [B7] 5 - |\n"
    new, changed = migrate_capo_text(old)
    assert changed and "capo-mode" not in new and "key: D" in new and "[D]" in new and "[A7]" in new
    # same sound before and after: shape E (sounding E) == D shapes + capo 2
    assert build_timeline(parse(new))["played"][0]["notes"][0]["midi"] == 64
    assert migrate_capo_text(new) == (new, False)  # idempotent
    raise_old = "key: C\ncapo: 2\ncapo-mode: raise\n| [C] 1 - - - |\n"
    assert migrate_capo_text(raise_old) == ("key: C\ncapo: 2\n| [C] 1 - - - |\n", True)
