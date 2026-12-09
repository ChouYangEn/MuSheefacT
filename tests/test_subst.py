from conftest import example_text
from mst import subst as S
from mst import theory as T
from mst.parser import parse

D = T.parse_key("D")


def names(chord, key=D, **kw):
    return [a["name"] for a in S.alternatives(T.parse_chord(chord), key, **kw)]


def test_rules_load():
    kinds = {r["kind"] for r in S.alt_rules("beautify", "functional", "by_quality", "passing")}
    assert {"beautify", "functional", "by_quality", "passing"} <= kinds
    assert len([r for r in S.alt_rules("beautify") if r.get("legacy")]) >= 40
    assert len(S.passing_rules()) >= 9


def test_alternatives_D_major_legacy_order():
    # first entries reproduce subst.js exactly (why strings verbatim)
    assert names("D")[:5] == ["Dadd9", "Dmaj7", "Dsus2", "D/F#", "D/A"]
    assert names("G")[:5] == ["Gmaj7", "Gadd9", "Gm", "G6", "Em7"]
    assert names("A")[:5] == ["Asus4", "A7", "A9", "A/C#", "D/A"]
    assert names("Bm")[:5] == ["Bm7", "Bm9", "Bmadd9", "Gmaj7", "Bm/A"]
    why = S.alternatives(T.parse_chord("D"), D)[0]["why"]
    assert why == "更開闊、現代（主和弦最常用的美化）"


def test_diatonic_check_filters_out_of_key():
    # E major in D (secondary dominant) must not get Emaj7 (D# is outside D major)
    assert "Emaj7" not in names("E")
    assert "Emaj7" in names("E", diatonic=False)


def test_minor_key_V_gets_dominant_options():
    am = T.parse_key("Am")
    alts = names("E", am)
    assert "E7" in alts and "Emaj7" not in alts and "Eadd9" not in alts


def test_passing_groups_and_insert():
    text = "key: C\n[V]\n| [C] 1 - - - | [Am] 6, - - - |\n"
    song = parse(text)
    groups = S.passing_groups(song)
    g = next(g for g in groups if g["insert"] == "G/B")
    assert g["from"] == "C" and g["to"] == "Am" and g["fit"] == 1
    out = S.apply_passing(text, g)
    assert out["n"] == 1 and "[C] 1 - [G/B] - - |" in out["text"]


def test_passing_chordlyric():
    text = "key: D\n[V]\n[D]午後的陽光灑[Bm]下\n"
    g = next(g for g in S.passing_groups(parse(text)) if g["insert"] == "A/C#")
    assert "[D]午後的[A/C#]陽光灑[Bm]下" in S.apply_passing(text, g)["text"]


def test_replace_and_progression():
    t = example_text("vineyard-guitar")
    r = S.replace_chord(t, "G", "Gmaj7")
    assert r["n"] == 4 and "[Gmaj7]" in r["text"] and "[G/B]" in r["text"]
    assert S.progression_chords(D, "1 5/7 6m 4") == ["D", "A/C#", "Bm", "G"]
    res = S.apply_progression(t, 0, "p1564")
    assert res["plan"][0]["to"] == "D"


def test_suggestions_shape():
    sg = S.suggestions(parse(example_text("morning-path-staff")))
    assert sg["key"] == "D" and sg["chords"] and sg["passing"]
    slash = next(c for c in sg["chords"] if c["name"] == "D/F#")
    assert slash["slash"]["type"] == "inversion"


def test_simplify_and_known():
    t = "key: C\n[V]\n| [Cmaj7] 1 - - - | [Dm7] 2 - - - | [G7sus4] 5 - - - | [Fmaj7/A] 4 - - - |\n"
    r = S.simplify(t)
    assert "[C]" in r["text"] and "[Dm]" in r["text"]
    r = S.simplify("key: C\n[V]\n| [F] 4 - - - | [C] 1 - - - |\n", known=["C", "G", "Am", "Dm"])
    assert "[Dm]" in r["text"] and not r["unresolved"]


def test_analyze_and_key_detect():
    a = S.analyze(parse(example_text("vineyard-guitar")))
    assert a["detected_keys"][0]["key"] == "D"
    row = next(r for r in a["chords"] if r["name"] == "A/C#")
    assert row["roman"] == "V/VII" and row["function"] == "D" and row["function_label"]
    assert S.numeral_jianpu(T.parse_chord("Am"), T.parse_key("Am")) == "6m"
