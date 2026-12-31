#!/usr/bin/env python
"""THIRD-PARTY-NOTICES.txt for the Windows installer: what we redistribute and its licenses.

    python packaging/make_notices.py STAGED_PYTHON_DIR OUT_FILE [--version X.Y.Z] [--python-build NAME]
                                     [--vendor NAME=VERSION=LICENSE_FILE ...] [--ai NAME=VERSION=LICENSE_FILE ...]

The installer redistributes:
  1. MuSheefacT itself (app\\) - for personal learning use (README「授權與用途」).
  2. Unmodified browser libraries in app\\static\\vendor\\ (--vendor, one per library: VexFlow, jsPDF) with
     their license files.
  3. An unmodified CPython 3.11 build from python-build-standalone (STAGED_PYTHON_DIR) and, installed into its
     Lib\\site-packages at build time, the runtime packages of packaging/requirements-installer.txt (Flask,
     Pillow, jsonschema ... and pip, which CPython ships).
This collects CPython's LICENSE.txt (its Windows layout already appends bzip2, Tcl/Tk and Tix), the licenses
of the other libraries compiled into it (OpenSSL, SQLite, zlib, libffi, XZ, mpdecimal, Expat), Tcl/Tk's
license.terms, and every license file of every *.dist-info in site-packages (so a package added to the lock
file appears on the next build without editing this file); a package without any license file fails the build.
The texts of the CPython built-ins follow packaging/make_notices.py of the owner's KaraStrum project.
Standard library only.
"""
from __future__ import annotations

import argparse
import re
import sys
from email.parser import Parser
from pathlib import Path

RULE = "=" * 78

# Licenses of libraries compiled into the CPython build (python-build-standalone's install_only archive keeps
# only CPython's LICENSE.txt). Apache-2.0's full text is taken from the copy pip ships.
BUILT_IN = [
    ("OpenSSL 3 (libcrypto-3-x64.dll, libssl-3-x64.dll)",
     "Copyright (c) 1998-2025 The OpenSSL Project Authors\n"
     "Copyright (c) 1995-1998 Eric A. Young, Tim J. Hudson\nAll rights reserved.\n\n"
     "Licensed under the Apache License, Version 2.0 (the full text follows at the end of this section).\n"
     "Source: https://www.openssl.org/source/", "apache"),
    ("SQLite (sqlite3.dll)",
     "The author disclaims copyright to this source code. In place of a legal notice, here is a blessing:\n"
     "    May you do good and not evil.\n    May you find forgiveness for yourself and forgive others.\n"
     "    May you share freely, never taking more than you give.\n"
     "SQLite is in the public domain: https://www.sqlite.org/copyright.html", None),
    ("zlib (zlib1.dll)",
     "Copyright (C) 1995-2024 Jean-loup Gailly and Mark Adler\n\n"
     "This software is provided 'as-is', without any express or implied warranty. In no event will the\n"
     "authors be held liable for any damages arising from the use of this software.\n\n"
     "Permission is granted to anyone to use this software for any purpose, including commercial\n"
     "applications, and to alter it and redistribute it freely, subject to the following restrictions:\n\n"
     "1. The origin of this software must not be misrepresented; you must not claim that you wrote the\n"
     "   original software. If you use this software in a product, an acknowledgment in the product\n"
     "   documentation would be appreciated but is not required.\n"
     "2. Altered source versions must be plainly marked as such, and must not be misrepresented as being\n"
     "   the original software.\n"
     "3. This notice may not be removed or altered from any source distribution.", None),
    ("libffi (libffi-8.dll)",
     "Copyright (c) 1996-2024 Anthony Green, Red Hat, Inc and others.\n\n" + "MIT", None),
    ("XZ Utils / liblzma (in _lzma.pyd)",
     "Copyright (C) The XZ Utils authors and contributors\n\n" + "0BSD", None),
    ("mpdecimal / libmpdec (in _decimal.pyd)",
     "Copyright (c) 2008-2024 Stefan Krah. All rights reserved.\n\n" + "BSD2", None),
    ("Expat (in pyexpat.pyd)",
     "Copyright (c) 1998-2000 Thai Open Source Software Center Ltd and Clark Cooper\n"
     "Copyright (c) 2001-2025 Expat maintainers\n\n" + "MIT", None),
]

MIT = """Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE."""

ZERO_BSD = """Permission to use, copy, modify, and/or distribute this software for any purpose with or without
fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS
SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE
AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT,
NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE."""

BSD2 = """Redistribution and use in source and binary forms, with or without modification, are permitted
provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions
   and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of
   conditions and the following disclaimer in the documentation and/or other materials provided
   with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR
IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE
USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE."""

BODIES = {"MIT": MIT, "0BSD": ZERO_BSD, "BSD2": BSD2}

# extra notes printed under a vendor library's license (what its single-file bundle contains)
VENDOR_NOTES = {
    "vexflow": "The VexFlow bundle embeds music font data (Bravura and Petaluma by Steinberg, SIL Open Font "
               "License 1.1, https://openfontlicense.org; Gonville by Simon Tatham); see "
               "https://github.com/0xfe/vexflow for the fonts' license details.",
    "jspdf": "The jsPDF bundle embeds third-party modules; their own @license headers are kept inside "
             "app\\static\\vendor\\jspdf.umd.min.js.",
}


def section(title: str, body: str) -> str:
    return f"\n{RULE}\n{title}\n{RULE}\n\n{body.rstrip()}\n"


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")


def dist_license(dist: Path) -> str:
    """License-Expression / License / license classifiers of a *.dist-info's METADATA ('' when none)."""
    try:
        meta = Parser().parsestr(read(dist / "METADATA"), headersonly=True)
    except OSError:
        return ""
    expr = (meta.get("License-Expression") or "").strip()
    if expr:
        return expr
    lic = (meta.get("License") or "").strip()
    if lic and "\n" not in lic and len(lic) < 60:
        return lic
    cls = [c.split("::")[-1].strip() for c in meta.get_all("Classifier") or [] if c.startswith("License ::")]
    return ", ".join(cls)


def license_files(dist: Path) -> list[Path]:
    if (dist / "licenses").is_dir():
        return sorted(p for p in (dist / "licenses").rglob("*") if p.is_file())
    return sorted(p for p in dist.iterdir()
                  if p.is_file() and re.match(r"(LICEN[CS]E|COPYING|NOTICE|AUTHORS)", p.name, re.I))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("python_dir", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--version", default="")
    ap.add_argument("--python-build", default="", help="e.g. cpython-3.11.18+20261110 (shown in the header)")
    ap.add_argument("--ai", action="append", default=[], metavar="NAME=VERSION=LICENSE_FILE",
                    help="an AI provider package in app\\ai-bundled and its license file")
    ap.add_argument("--vendor", action="append", default=[], metavar="NAME=VERSION=LICENSE_FILE",
                    help="a browser library in app\\static\\vendor and its license file")
    a = ap.parse_args(argv)
    py = a.python_dir
    lic = py / "LICENSE.txt"
    if not lic.is_file():
        raise SystemExit(f"{lic} not found")
    site = py / "Lib" / "site-packages"
    apache = next(iter(sorted(site.glob("pip-*.dist-info/licenses/**/packaging/LICENSE.APACHE"))), None)
    if apache is None:
        raise SystemExit("Apache-2.0 text (pip's vendored packaging/LICENSE.APACHE) not found")
    vendors, ais = [], []
    for v, into in [(v, vendors) for v in a.vendor] + [(v, ais) for v in a.ai]:
        name, ver, path = v.split("=", 2)
        if not Path(path).is_file():
            raise SystemExit(f"license file of {name} not found: {path}")
        into.append((name, ver, Path(path)))
    dists = sorted(site.glob("*.dist-info"), key=lambda d: d.name.lower())
    rows = []
    for d in dists:
        name, _, ver = d.name[:-10].partition("-")
        rows.append((name, ver, dist_license(d) or "(see its license files below)"))
        if not license_files(d):
            raise SystemExit(f"{d.name} has no license file")
    width = max([len(r[0]) for r in rows] + [20]) + 2

    out = [f"MuSheefacT {a.version} - third-party notices for the Windows installer".strip(), RULE, """
What the installer contains:

  1. MuSheefacT itself (app\\ folder), for personal learning use only.
  2. Browser libraries, unmodified, in app\\static\\vendor\\: {vendors}.
     They let the score views and the PDF export work without an internet connection.
  3. CPython 3.11 for Windows x64 (python\\ folder), an unmodified build by the python-build-standalone
     project (https://github.com/astral-sh/python-build-standalone){build}, licensed under the PSF License
     Agreement, with the libraries listed below compiled in.
  4. Python packages installed into python\\Lib\\site-packages\\ when the installer was built (exact
     versions, every file checked against its SHA-256; packaging/requirements-installer.txt):

{pkgs}

     Each package's own license files are also installed with it
     (python\\Lib\\site-packages\\<package>-<version>.dist-info\\) and reproduced below.

  5. The image reading component, unmodified, in app\\ai-bundled\\: {ais}. It only drives
     Anthropic's Claude Code, which is not included: install it and sign in with your own account.
""".format(ais=", ".join(f"{n} {v}" for n, v, _ in ais) or "none",
           vendors=", ".join(f"{n} {v}" for n, v, _ in vendors) or "none",
           build=f" - {a.python_build}" if a.python_build else "",
           pkgs="\n".join(f"       {n:<{width}}{v:<14}{lc}" for n, v, lc in rows))]

    for name, ver, path in vendors:
        note = VENDOR_NOTES.get(name.lower(), "")
        out.append(section(f"app\\static\\vendor - {name} {ver} - {path.name}",
                           read(path) + (f"\n\n{note}" if note else "")))
    for name, ver, path in ais:
        out.append(section(f"app\\ai-bundled - {name} {ver} - {path.name}", read(path)))
    out.append(section("CPython - LICENSE.txt (python\\LICENSE.txt)", read(lic)))
    for title, text, extra in BUILT_IN:
        body = text
        for key, full in BODIES.items():
            if body.endswith("\n\n" + key):
                body = body[: -len(key)] + full
        if extra == "apache":
            body += "\n\n" + read(apache)
        out.append(section(f"Built into CPython: {title}", body))
    for terms in (py / "tcl" / "tcl8.6" / "license.terms", py / "tcl" / "tk8.6" / "license.terms"):
        if terms.is_file():
            out.append(section(f"Tcl/Tk - {terms.relative_to(py).as_posix()}", read(terms)))
    for d in dists:
        for f in license_files(d):
            rel = f.relative_to(d).as_posix()
            out.append(section(f"python\\Lib\\site-packages: {d.name[:-10]} - {rel}", read(f)))
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text("\n".join(out) + "\n", encoding="utf-8", newline="\r\n")
    print(f"{a.out}: {a.out.stat().st_size:,} bytes, {len(out) - 1} sections, {len(rows)} packages")
    return 0


if __name__ == "__main__":
    sys.exit(main())
