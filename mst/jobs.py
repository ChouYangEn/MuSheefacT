"""In-process background jobs (long OCR calls) polled via ``GET /api/jobs/<id>``."""
from __future__ import annotations

import logging
import threading
import time
import uuid
from typing import Any, Callable

from . import config

log = logging.getLogger(__name__)
_jobs: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()


def _prune(now: float | None = None) -> None:
    """Keep at most ``ai.jobs.max_jobs`` jobs. Running jobs are never dropped, and neither is a finished job younger
    than ``ai.jobs.keep_done_s`` (a reloaded page can still collect its result); the oldest finished go first."""
    jcfg = config.get().get("ai", {}).get("jobs", {})
    limit = int(jcfg.get("max_jobs", 50))
    keep_s = float(jcfg.get("keep_done_s", 3600))
    if len(_jobs) <= limit:
        return
    now = time.time() if now is None else now
    done = sorted((j for j in _jobs.values() if j["status"] in ("done", "error")
                   and now - (j.get("finished") or j["created"]) >= keep_s), key=lambda j: j.get("finished") or j["created"])
    for j in done[: len(_jobs) - limit]:
        _jobs.pop(j["id"], None)


def submit(fn: Callable[[Callable[[str, float], None]], dict[str, Any]], kind: str = "job",
           on_done: Callable[[str, dict[str, Any]], None] | None = None) -> str:
    """Run ``fn(progress)`` in a thread; returns the job id.

    ``on_done(job_id, result)`` runs in the job thread after ``fn`` succeeded and before the job reports ``done``
    (it may add fields to ``result``, e.g. ``result_id``); its errors are logged, never fail the job."""
    jid = uuid.uuid4().hex[:12]
    job = {"id": jid, "kind": kind, "status": "running", "progress": 0.0, "message": "排隊中…", "created": time.time(),
           "result": None, "error": None, "finished": None}
    with _lock:
        _jobs[jid] = job
        _prune()

    def progress(msg: str, frac: float) -> None:
        job["message"], job["progress"] = msg, round(max(0.0, min(1.0, frac)), 3)

    def run() -> None:
        try:
            res = fn(progress)
            if on_done is not None and isinstance(res, dict):
                try:
                    on_done(jid, res)
                except Exception:  # the safety net must never cost the user the result itself
                    log.exception("job %s: on_done failed", jid)
            job["result"] = res
            job["finished"] = time.time()
            job["status"] = "done"
            job["progress"] = 1.0
        except Exception as exc:  # reported to the client
            job["finished"] = time.time()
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
        if job["result"].get("result_id"):
            out["result_id"] = job["result"]["result_id"]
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
