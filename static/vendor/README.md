# static/vendor — third-party browser libraries

`*.js` in this folder is **git-ignored**. The front end never hard-codes a library URL: everything comes from
`config.default.json` (override in `config.local.json` or `MST_*` env vars).

| Library | Config key | Needed for | Without it |
|---|---|---|---|
| VexFlow 4.x | `vendor.vexflow` = `{ "mode": "cdn" \| "local", "cdn": URL, "local": "static/vendor/vexflow.js" }` | 五線譜、簡易和弦五線譜、鋼琴分譜、低音（低音譜表） | those view buttons are disabled; 簡譜 / 吉他譜 / 分散譜 / TAB still work |
| jsPDF 2.x (optional) | `vendor.jspdf` = `{ "mode": "cdn" \| "local", "cdn": URL, "local": "static/vendor/jspdf.umd.min.js" }` | 匯出 → PDF as a file | PDF export opens the browser print dialog (A4, one page per sheet) → 另存為 PDF |

## CDN mode (default)

`static/js/api.js` (`MstApi.loadVexflow`) injects `<script src="<vendor.vexflow.cdn>">` at boot.
If the CDN fails it tries `vendor.vexflow.local`; if `window.Vex` is already defined (e.g. `app.py` injected the tag,
or the page is an exported standalone HTML), nothing is loaded.

## Local / offline mode

```bat
python scripts\fetch_vendor.py            :: downloads every library listed under config.vendor
python scripts\fetch_vendor.py vexflow    :: just VexFlow
```

then in `config.local.json`:

```json
{ "vendor": { "vexflow": { "mode": "local" } } }
```

Paths in config are relative to the repo root (`static/vendor/vexflow.js`); the page lives in `static/`, so the
loader strips the leading `static/`.

## Standalone HTML export

匯出 → MuSheetfacT HTML inlines the VexFlow source that was actually loaded (fetched again from the same URL),
plus all `static/js/*.js`, `css/style.css`, the data tables (`<script type="application/json" id="mst-data-*">`),
the public config and the format spec — the file then works offline from `file://`.
