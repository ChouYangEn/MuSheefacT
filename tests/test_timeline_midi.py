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
    song = parse(example_text("in-christ-staff"))
    tl = build_timeline(song)
    tail = [(p["idx"], p["pass"]) for p in tl["played"]][-9:]
    assert (35, 1) in [(p["idx"], p["pass"]) for p in tl["played"]]
    assert tail[-1] == (36, 2) and (35, 2) not in tail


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
    data = song_to_midi(parse(example_text("in-christ-staff")))
    assert data[:4] == b"MThd"
    length, fmt, ntracks, ppq = struct.unpack(">IHHH", data[4:14])
    assert (length, fmt, ntracks) == (6, 1, 4) and ppq == 480
    assert data.count(b"MTrk") == 4 and data.rstrip().endswith(b"\xff\x2f\x00")


def test_vlq():
    assert vlq(0) == b"\x00" and vlq(127) == b"\x7f" and vlq(128) == b"\x81\x00" and vlq(0x0FFFFFFF) == b"\xff\xff\xff\x7f"
