"""OCR results are never lost: every finished job is kept on disk (<paths.cache>/ocr-results/), listed by
/api/ocr/results, can be saved to the library once, and old ones are pruned (ai.ocr.keep_results)."""
from __future__ import annotations

import io
import time

import pytest

from mst import config, jobs, ocr_results
from mst.server import create_app


@pytest.fixture()
def client():
    app = create_app()
    app.config["TESTING"] = True
    return app.test_client()


def _png(color="white"):
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (200, 120), color).save(buf, "PNG")
    return buf.getvalue()


def _run_job(client, pages=1, hint=""):
    data = {"images[]": [(io.BytesIO(_png()), f"晨光 {i + 1}.png") for i in range(pages)], "mode": "whole", "hint": hint}
    r = client.post("/api/ocr", data=data, content_type="multipart/form-data")
    assert r.status_code == 202
    jid = r.get_json()["job_id"]
    j = jobs.wait(jid, 10)
    assert j["status"] == "done"
    return jid, client.get(f"/api/jobs/{jid}").get_json()


def test_finished_job_is_kept_on_disk(client):
    jid, j = _run_job(client, pages=2, hint="E♭ 大調")
    rid = j["result_id"]
    d = config.path("cache") / "ocr-results" / rid
    assert rid.endswith("-" + jid) and (d / "result.mst").read_text(encoding="utf-8") == j["text"]
    m = ocr_results.get(rid)
    assert m["job_id"] == jid and m["hint"] == "E♭ 大調" and m["mode"] == "whole" and m["library_id"] is None
    assert m["images"] == ["01-晨光-1.png", "02-晨光-2.png"] and all((d / n).is_file() for n in m["images"])
    assert m["image_names"] == ["晨光 1.png", "晨光 2.png"] and m["provider"] == "echo"


def test_results_api_list_get_image_save(client):
    jid, j = _run_job(client)
    rid = j["result_id"]
    lst = client.get("/api/ocr/results").get_json()
    assert lst["keep"] == 50 and lst["items"][0]["id"] == rid and "text" not in lst["items"][0]
    assert client.get(f"/api/ocr/results?job_id={jid}").get_json()["items"][0]["id"] == rid
    assert client.get("/api/ocr/results?job_id=nope").get_json()["items"] == []
    assert client.get("/api/ocr/results?limit=x").status_code == 400
    one = client.get(f"/api/ocr/results/{rid}").get_json()
    assert one["mst"] == j["text"] and one["createdAt"] > 0
    img = client.get(one["image_urls"][0])
    assert img.status_code == 200 and img.data.startswith(b"\x89PNG")
    assert client.get(f"/api/ocr/results/{rid}/images/../meta.json").status_code == 404
    assert client.get("/api/ocr/results/../../x").status_code == 404
    assert client.get("/api/ocr/results/nope").status_code == 404
    # save to the library: with images, unverified, and only once
    r = client.post(f"/api/ocr/results/{rid}/save")
    assert r.status_code == 201
    song = r.get_json()
    assert song["created"] and song["source_images"] and song["verified"] is False
    r2 = client.post(f"/api/ocr/results/{rid}/save")
    assert r2.status_code == 200 and r2.get_json()["id"] == song["id"] and not r2.get_json()["created"]
    assert len(client.get("/api/library").get_json()["items"]) == 1
    assert client.get(f"/api/ocr/results/{rid}").get_json()["library_id"] == song["id"]
    # the library song was deleted by the user → saving again makes a new one
    client.delete(f"/api/library/{song['id']}")
    assert client.post(f"/api/ocr/results/{rid}/save").status_code == 201
    assert client.post("/api/ocr/results/nope/save").status_code == 404


def test_sync_ocr_is_kept_too(client):
    r = client.post("/api/ocr", data={"images[]": (io.BytesIO(_png()), "p.png"), "sync": "1"},
                    content_type="multipart/form-data").get_json()
    assert ocr_results.get(r["result_id"])["job_id"] == "sync"


def test_failed_job_keeps_nothing_and_error_is_reported(client, monkeypatch):
    from mst.ai import ocr as ocr_mod

    def boom(*a, **k):
        raise RuntimeError("模型掛了")
    monkeypatch.setattr(ocr_mod, "ocr_images", boom)
    r = client.post("/api/ocr", data={"images[]": (io.BytesIO(_png()), "p.png")}, content_type="multipart/form-data")
    j = jobs.wait(r.get_json()["job_id"], 10)
    assert j["status"] == "error" and "模型掛了" in j["error"] and "result_id" not in j
    assert ocr_results.list_results() == []


def test_safety_net_failure_never_costs_the_result(client, monkeypatch):
    def broken(*a, **k):
        raise OSError("disk full")
    monkeypatch.setattr(ocr_results, "save", broken)
    _, j = _run_job(client)
    assert j["status"] == "done" and j["text"] and "result_id" not in j


def test_prune_keeps_newest(monkeypatch):
    monkeypatch.setattr(ocr_results, "keep_count", lambda: 3)
    t = [1_800_000_000.0]
    monkeypatch.setattr(ocr_results.time, "time", lambda: t[0])
    ids = []
    for i in range(5):
        t[0] += 60
        ids.append(ocr_results.save(f"job{i}", {"text": "title: x\n| 1 2 3 4 |\n"}, [("p.png", _png())]))
    kept = [m["id"] for m in ocr_results.list_results()]
    assert kept == ids[:1:-1] and ocr_results.get(ids[0]) is None
    assert sorted(p.name for p in ocr_results.root().iterdir()) == sorted(ids[2:])
    assert [m["id"] for m in ocr_results.list_results(limit=2)] == ids[:2:-1]


def test_same_second_results_do_not_collide(monkeypatch):
    monkeypatch.setattr(ocr_results.time, "time", lambda: 1_800_000_000.0)
    a = ocr_results.save("sync", {"text": "x"}, [])
    b = ocr_results.save("sync", {"text": "y"}, [])
    assert a != b and ocr_results.get(a)["text"] == "x" and ocr_results.get(b)["text"] == "y"


def test_keep_results_config_default():
    assert ocr_results.keep_count() == 50
    assert config.get()["ai"]["jobs"]["keep_done_s"] == 3600


def test_finished_jobs_survive_prune_for_a_while(monkeypatch):
    monkeypatch.setattr(jobs, "_jobs", {})
    monkeypatch.setitem(config.get()["ai"]["jobs"], "max_jobs", 2)
    ids = [jobs.submit(lambda p: {"text": "x"}) for _ in range(3)]
    for i in ids:
        jobs.wait(i, 5)
    jobs._prune()
    assert all(jobs.get(i) for i in ids)  # all finished just now → kept although over max_jobs
    jobs._prune(now=time.time() + 3601)
    assert sum(1 for i in ids if jobs.get(i)) == 2 and jobs.get(ids[0]) is None
