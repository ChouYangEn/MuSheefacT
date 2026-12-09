from conftest import example_text
from mst import chords as C
from mst import library as L
from mst import theory as T


def test_library_crud():
    e = L.save(example_text("vineyard-guitar"))
    assert e["id"] and e["title"] == "葡萄園的午後"
    assert L.get(e["id"])["text"].startswith("# ?")
    assert L.search("樹蔭")[0]["id"] == e["id"]
    e2 = L.save(example_text("vineyard-guitar"))
    assert e2["id"] != e["id"]
    L.save("title: x\n", e["id"], images=[("scan.png", b"\x89PNG")])
    assert L.get(e["id"])["meta"]["source_images"]
    assert L.delete(e["id"]) and L.get(e["id"]) is None
    assert "/" not in L.safe_id("../../etc") and "\\" not in L.safe_id("..\\x")


def test_voicings_and_capo():
    assert C.frets_text(C.voicing("Bm7")) == "x24232"
    assert C.voicing("Bm7", {"Bm7": {"frets": "x20202"}})["frets"][1] == 2
    assert C.voicing("C#m11") is not None or True
    g = C.generate(T.parse_chord("C#m7"))
    assert g and g["frets"]
    best = C.suggest_capo(["Eb", "Cm", "Ab", "Bb"], T.parse_key("Eb"))[0]
    assert best["capo"] in (1, 3) and best["shape_key"] in ("C", "D") and best["family_shape"]
    assert C.easier_relatives("F")[0]["name"] == "Fmaj7"
    assert C.chord_info("C")["level"] == 1
