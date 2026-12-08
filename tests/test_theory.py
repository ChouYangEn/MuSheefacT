from mst import theory as T


def test_parse_key_major_minor():
    d = T.parse_key("D")
    assert d["pc"] == 2 and d["mode"] == "major" and not d["useFlats"]
    fm = T.parse_key("F#m")
    assert fm["mode"] == "minor" and fm["relMajor"]["tonic"] == "A"
    assert T.parse_key("Eb")["useFlats"] is True
    assert T.parse_key("garbage")["name"] == "C"


def test_degree_pitch_roundtrip():
    key = T.parse_key("D")
    p = T.degree_to_pitch(key, 5, "", 0)
    assert p["letter"] == "A" and p["octave"] == 4 and p["midi"] == 69
    assert T.degree_to_pitch(key, 7, "", -1)["midi"] == 61  # C#4
    back = T.pitch_to_degree(key, p)
    assert back == {"degree": 5, "acc": "", "oct": 0}
    am = T.parse_key("Am")
    assert T.degree_to_pitch(am, 6)["letter"] == "A"  # minor keys use the relative major


def test_parse_chord_and_string():
    c = T.parse_chord("Em7(C)")
    assert c["root"] == "E" and c["quality"] == "m7" and c["alt"]["root"] == "C"
    assert T.chord_to_string(c) == "Em7(C)"
    s = T.parse_chord("A/C#")
    assert s["bass"] == "C#" and s["bassPc"] == 1
    assert T.parse_chord("N.C.")["nc"] is True
    assert T.parse_chord("Verse")["unparsed"] is True


def test_transpose_chord_letter_preserving():
    d, e = T.parse_key("D"), T.parse_key("E")
    assert T.transpose_chord_name("A/C#", 2, e, d) == "B/D#"
    assert T.transpose_chord_name("Bm7", 2, e, d) == "C#m7"
    eb = T.parse_key("Eb")
    assert T.transpose_chord_name("G", 1, T.transpose_key(T.parse_key("G"), 1), T.parse_key("G")) == "Ab"
    assert T.transpose_key(d, 1)["name"] == "Eb" and eb["useFlats"]


def test_numerals():
    d = T.parse_key("D")
    assert T.chord_to_numeral(T.parse_chord("Bm7"), d) == "vi7"
    assert T.chord_to_numeral(T.parse_chord("A/C#"), d) == "V/VII"
    assert T.chord_to_numeral(T.parse_chord("Em7"), d, "nashville") == "2m7"


def test_chord_tones_and_quality():
    assert T.normalize_quality("M7") == "maj7"
    assert T.normalize_quality("m7-5") == "m7b5"
    t = T.chord_tones(T.parse_chord("D/F#"))
    assert t["pcs"] == [2, 6, 9] and t["bassPc"] == 6
