"""In-process background jobs (long OCR calls) polled via ``GET /api/jobs/<id>``."""
from __future__ import annotations

import threading
import time
import uuid
from typing import Any, Callable

from . import config

_jobs: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()


def _prune() -> None:
    limit = int(config.get().get("ai", {}).get("jobs", {}).get("max_jobs", 50))
    if len(_jobs) <= limit:
        return
    done = sorted((j for j in _jobs.values() if j["status"] in ("done", "error")), key=lambda j: j["created"])
    for j in done[: len(_jobs) - limit]:
        _jobs.pop(j["id"], None)


def submit(fn: Callable[[Callable[[str, float], None]], dict[str, Any]], kind: str = "job") -> str:
    """Run ``fn(progress)`` in a thread; returns the job id."""
    jid = uuid.uuid4().hex[:12]
    job = {"id": jid, "kind": kind, "status": "running", "progress": 0.0, "message": "排隊中…", "created": time.time(),
           "result": None, "error": None}
    with _lock:
        _jobs[jid] = job
        _prune()

    def progress(msg: str, frac: float) -> None:
        job["message"], job["progress"] = msg, round(max(0.0, min(1.0, frac)), 3)

    def run() -> None:
        try:
            job["result"] = fn(progress)
            job["status"] = "done"
            job["progress"] = 1.0
        except Exception as exc:  # reported to the client
            job["status"] = "error"
            job["error"] = str(exc)
            job["hint"] = getattr(exc, "hint", "")

    threading.Thread(target=run, name=f"mst-job-{jid}", daemon=True).start()
    return jid


def get(jid: str) -> dict[str, Any] | None:
    job = _jobs.get(jid)
    if not job:
        return None
    out = {k: v for k, v in job.items() if k != "result"}
    if job["status"] == "done" and isinstance(job["result"], dict):
        out["result"] = job["result"]
        out["text"] = job["result"].get("text")
    return out


def wait(jid: str, timeout: float = 30.0) -> dict[str, Any] | None:
    """Block until the job finishes (tests / sync API)."""
    end = time.time() + timeout
    while time.time() < end:
        j = _jobs.get(jid)
        if j and j["status"] in ("done", "error"):
            return get(jid)
        time.sleep(0.02)
    return get(jid)
