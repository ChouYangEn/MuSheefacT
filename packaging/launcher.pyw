"""MuSheefacT launcher (installed version): a small control window + the default browser.

    pythonw.exe launcher.pyw [--no-browser] [--hidden]   start (when already running: just open the browser)
    python.exe  launcher.pyw --stop                       stop a running MuSheefacT (installer / uninstaller)

The installer puts this file next to app.py (%LOCALAPPDATA%\\Programs\\MuSheefacT\\app\\launcher.pyw). It starts
app.py with the bundled CPython (python\\python.exe, the runtime packages are already installed in it) in installed
mode (MUSHEEFACT_MODE=installed: settings, cache and logs in %LOCALAPPDATA%\\MuSheefacT, the library in
Documents\\MuSheefacT\\library - mst/config.py), bound to 127.0.0.1 on the first free port from 5002 (never
8765-8799, mst/desktop.py), with a random token for POST /api/quit.
Window buttons: open MuSheefacT, open the library folder, check for updates (and, when a newer release exists,
open the download page / the Setup exe in the browser - nothing is downloaded or installed by the launcher),
open the log, about & licenses, quit. Closing the window quits MuSheefacT. One copy per data folder (named
mutex); a second launch only opens the browser.
pythonw.exe has no console: the launcher's own output goes to logs\\launcher.log, the server's to logs\\server.log.
Standard library + tkinter only.
"""
from __future__ import annotations

import argparse
import http.client
import json
import os
import secrets
import subprocess
import sys
import threading
import time
import traceback
import webbrowser
from pathlib import Path

APP = Path(__file__).resolve().parent          # ...\MuSheefacT\app (app.py, mst\, static\, data\)
INSTALL = APP.parent                            # ...\MuSheefacT (python\, THIRD-PARTY-NOTICES.txt)
PY_DIR = INSTALL / "python"
sys.path.insert(0, str(APP))
os.environ["MUSHEEFACT_MODE"] = "installed"

from mst import __version__, config, desktop  # noqa: E402

LOCAL = config.local_dir()
LOGS = LOCAL / "logs"
RUN_FILE = LOCAL / "run" / "launcher.json"
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
TITLE = "MuSheefacT"


def _capture_output() -> None:
    """pythonw.exe: sys.stdout / sys.stderr are None - send prints and tracebacks to logs\\launcher.log."""
    if sys.stdout is not None and sys.stderr is not None:
        return
    try:
        LOGS.mkdir(parents=True, exist_ok=True)
        f = open(LOGS / "launcher.log", "a", encoding="utf-8", errors="replace", buffering=1)  # noqa: SIM115
    except OSError:
        return
    f.write(f"\n===== {time.strftime('%Y-%m-%d %H:%M:%S')} launcher {__version__} {' '.join(sys.argv[1:])} =====\n")
    if sys.stdout is None:
        sys.stdout = f
    if sys.stderr is None:
        sys.stderr = f


_capture_output()


def log_error(msg: str) -> None:
    try:
        LOGS.mkdir(parents=True, exist_ok=True)
        with open(LOGS / "launcher.log", "a", encoding="utf-8") as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg.rstrip()}\n")
    except OSError:
        pass


def call(port: int, method: str, path: str, token: str | None = None, timeout: float = 5) -> tuple[int, object]:
    """(status, json or None) of a request to the local server; (0, None) when unreachable."""
    try:
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
        headers = {"Content-Type": "application/json"} if method == "POST" else {}
        if token:
            headers["X-MuSheefacT-Control"] = token
        c.request(method, path, body=b"{}" if method == "POST" else None, headers=headers)
        r = c.getresponse()
        raw = r.read()
        try:
            return r.status, json.loads(raw.decode("utf-8"))
        except ValueError:
            return r.status, None
    except OSError:
        return 0, None


def alive(port: int) -> bool:
    return bool(port) and desktop.is_our_ping(*call(port, "GET", "/api/ping", timeout=3))


def ours(pid: int) -> bool:
    """pid runs our bundled Python (guards against PID reuse)."""
    return desktop.is_inside(desktop.process_image(pid), [PY_DIR])


def open_url(url: str) -> None:
    try:
        webbrowser.open(url)
    except Exception:  # noqa: BLE001
        log_error("webbrowser: " + traceback.format_exc())


def open_path(p: Path) -> None:
    try:
        p.mkdir(parents=True, exist_ok=True)
        os.startfile(str(p))  # noqa: S606 - our own folders
    except OSError:
        log_error("open: " + traceback.format_exc())


def open_log() -> None:
    f = LOGS / "server.log"
    if f.is_file():
        os.startfile(str(f))  # noqa: S606 - our own log file
    else:
        open_path(LOGS)


def library_dir() -> Path:
    try:
        return config.path("library")
    except Exception:  # noqa: BLE001 - a broken config.local.json: show the default place
        return config.documents_dir() / config.APP_FOLDER / "library"


def last_error(max_bytes: int = 64 << 10) -> str:
    """The last error-looking line of server.log, for the window."""
    try:
        with open(LOGS / "server.log", "rb") as f:
            f.seek(0, os.SEEK_END)
            f.seek(max(0, f.tell() - max_bytes))
            lines = f.read().decode("utf-8", "replace").splitlines()
    except OSError:
        return ""
    for ln in reversed(lines):
        s = ln.strip()
        if s and ("Error" in s or "Exception" in s or "錯誤" in s) and not s.startswith("File "):
            return s[:200]
    return ""


class ServerProc:
    def __init__(self) -> None:
        self.proc: subprocess.Popen | None = None
        self.port = 0
        self.token = ""
        self.expect_exit = False
        self.closing = False

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}/"

    def start(self) -> None:
        py = PY_DIR / "python.exe"
        if not py.is_file():
            raise RuntimeError(f"找不到內附的 Python：{py}（請重新安裝 MuSheefacT）")
        self.port = desktop.free_port()
        self.token = secrets.token_urlsafe(24)
        LOGS.mkdir(parents=True, exist_ok=True)
        logf = LOGS / "server.log"
        try:
            if logf.is_file() and logf.stat().st_size > (2 << 20):
                os.replace(logf, logf.with_name("server.prev.log"))
        except OSError:
            pass
        out = open(logf, "a", encoding="utf-8")  # noqa: SIM115
        out.write(f"\n===== {time.strftime('%Y-%m-%d %H:%M:%S')} MuSheefacT {__version__}, port {self.port} =====\n")
        out.flush()
        env = dict(os.environ, MUSHEEFACT_MODE="installed", MUSHEEFACT_CONTROL_TOKEN=self.token,
                   PYTHONUNBUFFERED="1", PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
        for k in ("PYTHONHOME", "PYTHONPATH", "VIRTUAL_ENV", "__PYVENV_LAUNCHER__", "MST_ROOT"):
            env.pop(k, None)
        self.expect_exit = False
        self.proc = subprocess.Popen(
            [str(py), "-X", "utf8", str(APP / "app.py"), "--no-browser", "--host", "127.0.0.1", "--port", str(self.port)],
            cwd=str(APP), env=env, stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW)
        out.close()
        t0 = time.time()
        while time.time() - t0 < 60:
            if self.proc.poll() is not None:
                why = last_error()
                raise RuntimeError("伺服器啟動失敗" + (f"：{why}" if why else "") + "（按「開啟記錄檔」看完整內容）")
            if alive(self.port):
                if self.closing:
                    self.stop()
                    return
                desktop.write_run(RUN_FILE, {"launcher_pid": os.getpid(), "server_pid": self.proc.pid, "port": self.port,
                                             "token": self.token, "started": time.time(), "version": __version__})
                return
            time.sleep(0.3)
        raise RuntimeError("伺服器 60 秒內沒有回應（按「開啟記錄檔」看完整內容）")

    def running(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def stop(self, timeout: float = 10) -> None:
        if not self.running():
            return
        self.expect_exit = True
        call(self.port, "POST", "/api/quit", token=self.token, timeout=5)
        try:
            self.proc.wait(timeout)  # type: ignore[union-attr]
        except subprocess.TimeoutExpired:
            desktop.kill_tree(self.proc.pid)  # type: ignore[union-attr]
            try:
                self.proc.wait(10)  # type: ignore[union-attr]
            except subprocess.TimeoutExpired:
                pass


def stop_running(timeout: float = 20) -> int:
    """--stop: ask the running copy (run file) to quit; end its processes by PID - only ours - if it does not."""
    run = desktop.read_run(RUN_FILE)
    if not run:
        return 0
    port, token = int(run.get("port") or 0), run.get("token")
    spid, lpid = int(run.get("server_pid") or 0), int(run.get("launcher_pid") or 0)
    if port and token and alive(port):
        call(port, "POST", "/api/quit", token=str(token), timeout=5)
    t0 = time.time()
    while time.time() - t0 < timeout and ((spid and ours(spid)) or (lpid and lpid != os.getpid() and ours(lpid))):
        time.sleep(0.3)
    for pid in (spid, lpid):
        if pid and pid != os.getpid() and ours(pid):
            desktop.kill_tree(pid)
    try:
        RUN_FILE.unlink()
    except OSError:
        pass
    return 0


def run_gui(args: argparse.Namespace) -> int:
    import tkinter as tk
    from tkinter import messagebox, ttk

    srv = ServerProc()
    try:  # crisp text on scaled displays
        import ctypes

        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    except Exception:  # noqa: BLE001
        pass
    root = tk.Tk()
    root.report_callback_exception = lambda *exc: log_error("tkinter: " + "".join(traceback.format_exception(*exc)))
    root.title(TITLE)
    root.resizable(False, False)
    try:
        root.iconbitmap(str(APP / "packaging" / "musheefact.ico"))
    except tk.TclError:
        pass
    font = ("Microsoft JhengHei UI", 10)
    style = ttk.Style(root)
    style.configure(".", font=font)
    style.configure("Title.TLabel", font=("Microsoft JhengHei UI", 15, "bold"), foreground="#8a2a1a")
    style.configure("Big.TButton", font=("Microsoft JhengHei UI", 11, "bold"), padding=(10, 8))
    style.configure("Dim.TLabel", foreground="#666666", font=("Microsoft JhengHei UI", 9))

    frm = ttk.Frame(root, padding=16)
    frm.grid(sticky="nsew")
    ttk.Label(frm, text="MuSheefacT 樂譜工作台", style="Title.TLabel").grid(row=0, column=0, columnspan=2, sticky="w")
    ttk.Label(frm, text=f"版本 {__version__}", style="Dim.TLabel").grid(row=1, column=0, columnspan=2, sticky="w")
    state = tk.StringVar(value="● 啟動中…")
    state_lbl = tk.Label(frm, textvariable=state, font=font, fg="#9a6700", anchor="w")
    state_lbl.grid(row=2, column=0, columnspan=2, sticky="we", pady=(4, 10))

    b_open = ttk.Button(frm, text="開啟 MuSheefacT", style="Big.TButton", command=lambda: open_url(srv.url))
    b_open.grid(row=3, column=0, columnspan=2, sticky="we")
    b_lib = ttk.Button(frm, text="開啟曲庫資料夾", command=lambda: open_path(library_dir()))
    b_lib.grid(row=4, column=0, sticky="we", pady=(8, 0), padx=(0, 4))
    b_upd_check = ttk.Button(frm, text="檢查更新")
    b_upd_check.grid(row=4, column=1, sticky="we", pady=(8, 0), padx=(4, 0))
    b_logs = ttk.Button(frm, text="開啟記錄檔", command=open_log)
    b_logs.grid(row=5, column=0, sticky="we", pady=(6, 0), padx=(0, 4))
    b_about = ttk.Button(frm, text="關於與授權")
    b_about.grid(row=5, column=1, sticky="we", pady=(6, 0), padx=(4, 0))
    msg = tk.StringVar(value="")
    ttk.Label(frm, textvariable=msg, style="Dim.TLabel", wraplength=330, justify="left").grid(
        row=6, column=0, columnspan=2, sticky="we", pady=(10, 0))
    b_quit = ttk.Button(frm, text="結束 MuSheefacT")
    b_quit.grid(row=7, column=0, columnspan=2, sticky="we", pady=(10, 0))
    ttk.Label(frm, text="使用期間請保持這個視窗開著（可以縮小）；關閉就會結束 MuSheefacT。",
              style="Dim.TLabel", wraplength=330).grid(row=8, column=0, columnspan=2, sticky="w", pady=(6, 0))
    upd_frame = ttk.Frame(frm)  # shown (row 9) only when a newer release is known
    upd_var = tk.StringVar(value="")
    tk.Label(upd_frame, textvariable=upd_var, font=font, fg="#1565c0", anchor="w", justify="left",
             wraplength=330).grid(row=0, column=0, columnspan=2, sticky="we")
    b_page = ttk.Button(upd_frame, text="開啟下載頁")
    b_page.grid(row=1, column=0, sticky="we", pady=(4, 0), padx=(0, 4))
    b_inst = ttk.Button(upd_frame, text="下載安裝檔")
    for f in (upd_frame, frm):
        f.columnconfigure(0, weight=1, uniform="u")
        f.columnconfigure(1, weight=1, uniform="u")
    server_buttons = (b_open, b_upd_check)

    def ui(fn, *a, **kw):  # run on the tk thread
        root.after(0, lambda: fn(*a, **kw))

    def set_state(text: str, color: str) -> None:
        state.set(text)
        state_lbl.configure(fg=color)

    def enable(on: bool) -> None:
        for b in server_buttons:
            b.state(["!disabled"] if on else ["disabled"])

    def repo() -> str:
        return str(config.get().get("update", {}).get("repo") or "ChouYangEn/MuSheefacT")

    def show_update(j: dict) -> None:
        page = desktop.release_link(j.get("download_url"), repo()) or desktop.release_link(j.get("url"), repo())
        if not page:
            return
        upd_var.set(f"有新版本 MuSheefacT {j.get('latest')}（目前 {__version__}）：下載安裝檔直接執行就會升級，"
                    "曲庫與設定都會保留。")
        b_page.configure(command=lambda: open_url(page))
        inst = desktop.release_link((j.get("installer") or {}).get("url"), repo())
        if inst:
            b_inst.configure(command=lambda: open_url(inst))
            b_inst.grid(row=1, column=1, sticky="we", pady=(4, 0), padx=(4, 0))
        upd_frame.grid(row=9, column=0, columnspan=2, sticky="we", pady=(10, 0))

    def check_update(force: bool) -> None:
        port = srv.port

        def work() -> None:
            st, j = call(port, "GET", "/api/update" + ("?force=1" if force else ""), timeout=20)
            if st != 200 or not isinstance(j, dict):
                if force:
                    ui(msg.set, "無法檢查更新（伺服器沒有回應）")
                return
            if j.get("newer"):
                ui(show_update, j)
                if force:
                    ui(msg.set, "")
            elif force:
                if j.get("latest"):
                    ui(msg.set, f"已經是最新版（{__version__}）")
                else:
                    ui(msg.set, "查不到最新版本（沒有網路？）" + (f"：{j['error']}" if j.get("error") else ""))

        if force:
            msg.set("正在檢查更新…")
        threading.Thread(target=work, daemon=True).start()

    def about() -> None:
        notices = INSTALL / "THIRD-PARTY-NOTICES.txt"
        text = (f"MuSheefacT {__version__}（Music Sheet Artifact 樂譜工作台）\n"
                "僅供個人學習使用。\n\n"
                f"程式：{INSTALL}\n設定與記錄：{LOCAL}\n曲庫：{library_dir()}\n\n"
                "內附 Python（CPython 3.11）與 Flask 等套件、VexFlow、jsPDF，各自的授權列在 "
                "THIRD-PARTY-NOTICES.txt。\n\n要開啟授權說明嗎？")
        if messagebox.askyesno(TITLE, text, parent=root) and notices.is_file():
            os.startfile(str(notices))  # noqa: S606 - our own file

    def start(first: bool) -> None:
        enable(False)
        set_state("● 啟動中…", "#9a6700")

        def work() -> None:
            try:
                srv.start()
            except Exception as e:  # noqa: BLE001
                log_error("start: " + traceback.format_exc())
                ui(set_state, "● 無法啟動", "#c62828")
                ui(msg.set, f"{e}")
                ui(b_quit.configure, text="重新啟動")
                return
            if not srv.running():
                return
            ui(set_state, f"● 執行中　{srv.url}", "#1b7f3b")
            ui(msg.set, "")
            ui(enable, True)
            ui(b_quit.configure, text="結束 MuSheefacT")
            check_update(False)  # the server checks at most once a day (config update.*); offline = silent
            if first and not args.no_browser:
                open_url(srv.url)

        threading.Thread(target=work, daemon=True).start()

    def quit_all() -> None:
        srv.closing = True
        set_state("● 正在結束…", "#9a6700")
        enable(False)
        b_quit.state(["disabled"])

        def work() -> None:
            srv.stop()
            desktop.clear_run(RUN_FILE, os.getpid())
            ui(root.destroy)

        threading.Thread(target=work, daemon=True).start()

    def on_quit_button() -> None:
        if srv.running() or b_quit.cget("text") != "重新啟動":
            quit_all()
        else:
            srv.closing = False
            start(False)

    b_upd_check.configure(command=lambda: check_update(True))
    b_about.configure(command=about)
    b_quit.configure(command=on_quit_button)
    root.protocol("WM_DELETE_WINDOW", quit_all)

    def watch() -> None:
        p = srv.proc
        if p is not None and p.poll() is not None and not srv.expect_exit:
            code = p.returncode
            srv.proc = None
            if code == 0:  # POST /api/quit from outside (installer, --stop): go away too
                desktop.clear_run(RUN_FILE, os.getpid())
                root.destroy()
                return
            log_error(f"server exited with {code}")
            set_state("● 伺服器意外停止", "#c62828")
            why = last_error()
            msg.set((f"最後的錯誤：{why}\n" if why else "") + "按「開啟記錄檔」看完整內容；按下方按鈕重新啟動。")
            enable(False)
            b_quit.configure(text="重新啟動")
        root.after(1000, watch)

    if args.hidden:
        root.withdraw()
    root.after(1000, watch)
    start(True)
    root.mainloop()
    if srv.running():  # window closed some other way
        srv.stop()
    desktop.clear_run(RUN_FILE, os.getpid())
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="MuSheefacT launcher")
    ap.add_argument("--stop", action="store_true", help="stop a running MuSheefacT and exit")
    ap.add_argument("--no-browser", action="store_true", help="do not open the browser")
    ap.add_argument("--hidden", action="store_true", help="no window (tests)")
    args = ap.parse_args(argv)
    if args.stop:
        return stop_running()
    owner, _handle = desktop.acquire_mutex(desktop.mutex_name(LOCAL))
    if not owner:  # already running: just bring up the browser
        t0 = time.time()
        while time.time() - t0 < 60:
            run = desktop.read_run(RUN_FILE)
            if run.get("port") and alive(int(run["port"])):
                if not args.no_browser:
                    open_url(f"http://127.0.0.1:{int(run['port'])}/")
                return 0
            time.sleep(0.5)
        return 0
    try:
        return run_gui(args)
    except Exception:  # noqa: BLE001 - pythonw has no console: keep the reason
        log_error("launcher: " + traceback.format_exc())
        raise


if __name__ == "__main__":
    sys.exit(main())
