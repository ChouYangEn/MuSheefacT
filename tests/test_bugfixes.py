"""Regression tests for reviewer-reported CLI / server / library / AI bugs (A..J)."""
import base64
import json

import pytest
from click.testing import CliRunner

from conftest import ROOT
from mst import library as L
from mst.cli import main
from mst.server import create_app

AB = str(ROOT / "data" / "examples" / "abide-guitar.mst")
PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 16


@pytest.fixture()
def client():
    app = create_app()
    app.config["TESTING"] = True
    return app.test_client()


def cli(*args):
    return CliRunner().invoke(main, list(args), catch_exceptions=False)


# ---- A: image filename suffix / validation

@pytest.mark.parametrize("name", ["x.p?g", "x.b:evil", "x.exe", "noext"])
def test_image_suffix_whitelisted(name):
    e = L.save("title: A\n", "a-song", images=[(name, PNG)])
    (stored,) = e["source_images"]
    assert stored.endswith(".png") and ":" not in stored and "?" not in stored
    files = list((L.root() / "a-song.images").iterdir())
    assert [f.name for f in files] == [stored]


def test_image_jpeg_suffix_kept():
    e = L.save("title: A\n", "a-song", images=[("scan.JPEG", b"\xff\xd8\xff\xe0" + b"\0" * 8)])
    assert e["source_images"] == ["01-scan.jpeg"]


def test_non_image_rejected_before_writing():
    with pytest.raises(ValueError):
        L.save("title: A\n", "a-song", images=[("x.png", b"not an image")])
    assert not (L.root() / "a-song.mst").exists()
    assert "a-song" not in L.load_index()["songs"]


def test_put_library_bad_image_400(client):
    bad = "data:image/png;base64," + base64.b64encode(b"hello").decode()
    r = client.put("/api/library/b-song", json={"mst": "title: B\n", "images": [{"name": "x.p?g", "data": bad}]})
    assert r.status_code == 400 and r.get_json()["error"]
    assert not (L.root() / "b-song.mst").exists()
    good = "data:image/png;base64," + base64.b64encode(PNG).decode()
    r = client.put("/api/library/b-song", json={"mst": "title: B\n", "images": [{"name": "x.p?g", "data": good}]})
    assert r.status_code == 200 and r.get_json()["source_images"] == ["01-x.png"]


# ---- B: ids that slugify to nothing must not alias the song "song"

@pytest.mark.parametrize("bad", ["..", "!!!", "...", "  ", "-_-"])
def test_safe_id_rejects_empty_slug(bad):
    with pytest.raises(ValueError):
        L.safe_id(bad)


def test_cli_rm_bad_id_keeps_song():
    L.save("title: song\n", "song")
    for bad in ("!!!", ".."):
        r = cli("lib", "rm", bad, "--json")
        assert r.exit_code == 2 and json.loads(r.output)["error"]
        assert cli("lib", "get", bad).exit_code == 2
    assert L.get("song")


def test_server_bad_id_400(client):
    L.save("title: song\n", "song")
    assert client.delete("/api/library/%21%21%21").status_code == 400
    assert client.get("/api/library/%21%21%21").status_code == 400
    assert client.put("/api/library/%21%21%21", json={"mst": "title: x\n"}).status_code == 400
    assert L.get("song")["text"] == "title: song\n"


def test_new_id_still_falls_back():
    assert L.save("title: !!!\n")["id"] == "song"


# ---- C: --json must still honour -i / -o

def _copy(tmp_path, name="s.mst"):
    p = tmp_path / name
    p.write_text((ROOT / "data" / "examples" / "abide-guitar.mst").read_text(encoding="utf-8"), encoding="utf-8")
    return p


@pytest.mark.parametrize("args", [
    ("fmt", "{src}", "--upgrade", "-o", "{out}"),
    ("transpose", "{src}", "-s", "2", "-o", "{out}"),
    ("chords", "apply", "{src}", "--op", '{{"op":"replace","from":"D","to":"Dadd9"}}', "-o", "{out}"),
    ("chords", "simplify", "{src}", "--known", "D G A", "-o", "{out}"),
    ("ai", "fix", "{src}", "keep", "-o", "{out}"),
    ("ai", "compose", "a song", "-o", "{out}"),
])
def test_json_with_out_writes_file(tmp_path, args):
    src, out = _copy(tmp_path), tmp_path / "out.mst"
    r = cli(*[a.format(src=src, out=out) for a in args], "--json")
    assert r.exit_code == 0, r.output
    res = json.loads(r.output)
    assert out.read_text(encoding="utf-8") == res["text"]


@pytest.mark.parametrize("args", [
    ("fmt", "{src}", "--upgrade", "-i"),
    ("chords", "apply", "{src}", "--op", '{{"op":"replace","from":"D","to":"Dadd9"}}', "-i"),
    ("ai", "fix", "{src}", "keep", "-i"),
])
def test_json_with_in_place_writes_file(tmp_path, args):
    src = _copy(tmp_path)
    r = cli(*[a.format(src=src) for a in args], "--json")
    assert r.exit_code == 0, r.output
    assert src.read_text(encoding="utf-8") == json.loads(r.output)["text"]


def test_lib_get_json_with_out(tmp_path):
    L.save("title: G\n", "g-song")
    out = tmp_path / "g.mst"
    r = cli("lib", "get", "g-song", "-o", str(out), "--json")
    assert json.loads(r.output)["id"] == "g-song" and out.read_text(encoding="utf-8") == "title: G\n"
