"""Helpers of the Windows launcher (packaging/launcher.pyw), kept here so they can be unit-tested.

Standard library only: the launcher runs them on the bundled interpreter before Flask is imported.

- ports: the server binds 127.0.0.1 on the first free port from 5002. 8765-8799 is never used - that range
  belongs to another local app of the owner (KaraStrum), which may run on the same computer.
- single instance: one named mutex per data folder (``Local\\MuSheefacT-<hash of local_dir>``).
- the run file (``<local_dir>/run/launcher.json``): port, token and PIDs of the running copy, for
  ``launcher.pyw --stop`` (the installer / uninstaller) and for a second launch that only opens the browser.
- PID checks: a PID from the run file is only ended when its executable is inside our own Python folder
  (guards against PID reuse after a crash or reboot).
"""
from __future__ import annotations

import hashlib
import json
import os
import socket
from pathlib import Path
from typing import Callable, Iterable

PORT_START = 5002
PORT_COUNT = 200
RESERVED_PORTS = range(8765, 8800)  # KaraStrum's range: never bind here
APP_NAME = "MuSheefacT"


def candidate_ports(start: int = PORT_START, count: int = PORT_COUNT,
                    avoid: Iterable[int] = RESERVED_PORTS) -> list[int]:
    """Ports to try in order: start, start+1, ... (count of them), without the reserved range and > 65535."""
    bad = set(avoid)
    return [p for p in range(start, min(start + count, 65536)) if p not in bad and p > 0]


def pick_port(is_free: Callable[[int], bool], start: int = PORT_START, count: int = PORT_COUNT,
              avoid: Iterable[int] = RESERVED_PORTS) -> int | None:
    """The first candidate port for which ``is_free(port)`` is true; None when all are taken."""
    for p in candidate_ports(start, count, avoid):
        if is_free(p):
            return p
    return None


def port_is_free(port: int, host: str = "127.0.0.1") -> bool:
    """True when nothing listens on host:port (bind test; exclusive on Windows so a shared bind is not missed)."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            s.bind((host, port))
            return True
        except OSError:
            return False


def free_port(is_free: Callable[[int], bool] = port_is_free, os_port: Callable[[], int] | None = None) -> int:
    """First free port from 5002 (see :func:`pick_port`); if all 200 are taken, one the OS assigns that is not
    in the reserved range."""
    p = pick_port(is_free)
    if p is not None:
        return p

    def ask_os() -> int:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", 0))
            return int(s.getsockname()[1])

    os_port = os_port or ask_os
    for _ in range(20):
        p = os_port()
        if p not in RESERVED_PORTS:
            return p
    raise OSError("no free port")


def mutex_name(local_dir: Path | str) -> str:
    """Name of the single-instance mutex: one per data folder (case-insensitive, like Windows paths)."""
    h = hashlib.sha1(str(local_dir).lower().encode("utf-8")).hexdigest()[:16]
    return f"Local\\{APP_NAME}-{h}"


def acquire_mutex(name: str) -> tuple[bool, object]:
    """(True, handle) when this process now owns the named mutex; (False, handle) when another one does.
    Keep the handle alive for the life of the process. Always (True, None) outside Windows."""
    if os.name != "nt":
        return True, None
    import ctypes

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)  # type: ignore[attr-defined]
    k32.CreateMutexW.restype = ctypes.c_void_p
    h = k32.CreateMutexW(None, False, name)
    return ctypes.get_last_error() != 183, h  # ERROR_ALREADY_EXISTS


def is_inside(path: str | os.PathLike | None, roots: Iterable[str | os.PathLike]) -> bool:
    """True when ``path`` lies inside one of ``roots`` (normalised, case-insensitive on Windows)."""
    if not path:
        return False
    p = os.path.normcase(os.path.abspath(str(path)))
    for r in roots:
        r = os.path.normcase(os.path.abspath(str(r))).rstrip("\\/")
        if r and p.startswith(r + os.sep):
            return True
    return False


def process_image(pid: int) -> str | None:
    """Full path of a running process' executable (None when it does not run or is not ours to query)."""
    if os.name != "nt" or not pid:
        return None
    import ctypes
    from ctypes import wintypes

    k32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    k32.OpenProcess.restype = wintypes.HANDLE
    h = k32.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return None
    try:
        code = wintypes.DWORD()
        if k32.GetExitCodeProcess(h, ctypes.byref(code)) and code.value != 259:  # STILL_ACTIVE
            return None
        buf = ctypes.create_unicode_buffer(32768)
        n = wintypes.DWORD(len(buf))
        return buf.value if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)) else None
    finally:
        k32.CloseHandle(h)


def kill_tree(pid: int) -> None:
    """End a process and its children (taskkill /T /F)."""
    import subprocess

    subprocess.run(["taskkill", "/PID", str(int(pid)), "/T", "/F"], capture_output=True,
                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), check=False)


def read_run(path: Path) -> dict:
    """The run file as a dict ({} when missing or unreadable)."""
    try:
        v = json.loads(Path(path).read_text(encoding="utf-8"))
        return v if isinstance(v, dict) else {}
    except (OSError, ValueError):
        return {}


def write_run(path: Path, data: dict) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data), encoding="utf-8")
    os.replace(tmp, path)


def clear_run(path: Path, launcher_pid: int) -> None:
    """Delete the run file, but only when it is still this launcher's."""
    if read_run(path).get("launcher_pid") == launcher_pid:
        try:
            Path(path).unlink()
        except OSError:
            pass


def is_our_ping(status: int, body: object) -> bool:
    """GET /api/ping answered by a MuSheefacT server (not some other program on that port)."""
    return status == 200 and isinstance(body, dict) and body.get("app") == APP_NAME


def release_link(url: object, repo: str) -> str | None:
    """A link from the update check, only when it points into the project's own GitHub releases."""
    ok = isinstance(url, str) and len(url) < 400 and url.startswith(f"https://github.com/{repo}/releases/")
    return url if ok else None  # type: ignore[return-value]
