"""排版方案 phase B (MST-SPEC §14.3): measure numbering shared with the renderer, preset status, presets saved with a song."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from mst import library as L
from mst import songpkg as P
from mst.parser import parse

ROOT = Path(__file__).resolve().parent

SONG = ("title: 編號\nkey: C\ntime: 4/4\n\n[A]\n| 1 2 3 4 | 5 - - - |\nw: 一 二 三 四 五\n"
        "[C]我們 [G]一起唱\n>> A\n\n[B]\n| 1 1 1 1 |\nv2: | 5 5 5 5 |\n| 2 2 2 2 | 3 3 3 3 |\ntab: | 0 1 2 3 |\n")


def test_measure_index_numbers_melody_measures_in_order():
    idx = P.measure_index(parse(SONG))
    # chord-lyric and >> lines have no measures; v2 / tab measures are not counted again
    assert [(x["ln"], x["mi"]) for x in idx] == [(5, 0), (5, 1), (11, 0), (13, 0), (13, 1)]


def test_measure_index_repeats_not_unrolled():
    idx = P.measure_index(parse("key: C\n|: 1 2 3 4 :| 5 - - - |\n"))
    assert len(idx) == 2


@pytest.mark.parametrize("path", sorted((ROOT / "fixtures" / "songs").glob("*.mst")) + [ROOT / "fixtures" / "v2-full.mst"],
                         ids=lambda p: p.name)
def test_measure_index_counts_every_measure(path):
    song = parse(path.read_text(encoding="utf-8"))
    total = sum(len(line["measures"]) for sec in song["sections"] for line in sec["lines"] if line["type"] == "melody")
    assert len(P.measure_index(song)) == total


def test_layout_status_stale_and_beyond():
    sha = P.sha256(SONG.encode("utf-8"))
    st = P.layout_status(SONG, {"based_on_sha": sha, "breaks": [1, 3, 9]})
    assert st == {"stale": False, "measures": 5, "beyond": [9]}
    crlf = SONG.replace("\n", "\r\n")
    assert not P.layout_status(crlf, {"based_on_sha": sha})["stale"]      # line ends do not count
    assert P.layout_status(SONG + "| 1 |\n", {"based_on_sha": sha})["stale"]
    assert not P.layout_status(SONG, {"based_on_sha": None})["stale"]


@pytest.fixture
def client():
    from mst.server import create_app
    return create_app().test_client()


def test_save_with_presets_new_and_existing(client):
    preset = {"name": "我的排版 1", "density": 0.85, "breaks": [1, 3], "page_breaks": [1], "spacing": {"marginTop": 30}}
    r = client.post("/api/library", json={"mst": SONG, "layout_presets": {"version": 1, "layouts": [preset]},
                                         "active_layout": "我的排版 1"})
    j = r.get_json()
    assert r.status_code == 200 and j["active_layout"] == "我的排版 1"
    lay = j["layout_presets"]["layouts"][0]
    assert lay["breaks"] == [1, 3] and lay["page_breaks"] == [1] and lay["spacing"] == {"marginTop": 30}
    assert lay["based_on_sha"] == P.sha256(SONG.encode("utf-8"))   # stamped with the saved content
    sid = j["id"]
    # the content is untouched by layouts
    assert (L.root() / sid / "content.mst").read_bytes() == SONG.encode("utf-8")
    # saving again without presets keeps them
    r = client.put(f"/api/library/{sid}", json={"mst": SONG + "\n"})
    assert r.status_code == 200 and L.get_layouts(sid)["layouts"][0]["name"] == "我的排版 1"
    # bad presets: nothing is written
    before = (L.root() / sid / "content.mst").read_bytes()
    bad = client.put(f"/api/library/{sid}", json={"mst": "title: x\n", "layout_presets": {"version": 1, "layouts": [{"name": ""}]}})
    assert bad.status_code == 400 and (L.root() / sid / "content.mst").read_bytes() == before
    bad = client.put(f"/api/library/{sid}", json={"mst": "title: x\n", "layout_presets": {"version": 1, "layouts": []},
                                                  "active_layout": "nope"})
    assert bad.status_code == 400 and (L.root() / sid / "content.mst").read_bytes() == before
    # 原稿排版 again (active_layout null), presets replaced
    r = client.put(f"/api/library/{sid}", json={"mst": SONG, "layout_presets": {"version": 1, "layouts": []}, "active_layout": None})
    assert r.status_code == 200 and r.get_json()["active_layout"] is None and r.get_json()["layout_presets"]["layouts"] == []
    m = json.loads((L.root() / sid / "manifest.json").read_text(encoding="utf-8"))
    assert m["active_layout"] is None
