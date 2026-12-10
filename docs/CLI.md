# `mst` 命令列

> 安裝：`run.bat` 會建立 `.venv` 並安裝 `requirements.txt`；要用 `mst` 指令再執行一次 `.venv\Scripts\pip install -e .`。
> 也可以不安裝：`.venv\Scripts\python -m mst ...`。
> 每個子命令都支援 `--json`（機器可讀，給 AI agent／腳本）；有 `-o OUT`／`-i` 時先寫檔，再把 JSON 印到 stdout。所有檔案以 UTF-8 讀寫；`FILE` 寫 `-` 代表 stdin。
> 全域選項：`mst --set KEY=VALUE ...`（覆蓋設定，可重複；值可寫 JSON），例：`mst --set ai.provider=echo ocr page.jpg`。
> 結束碼：0 成功；1 驗證有 error／找不到（含輸入檔讀不到、不是 UTF-8、`ocr` 給的不是圖片；`--json` 時錯誤也是 JSON）；2 參數錯；3 需要瀏覽器或可選套件；4 AI provider 不可用或呼叫失敗（含 `ai.provider` 未設定、`ocr` 用了不支援圖片的 provider、缺 `data/prompts/ocr_rules.md`）。

## 解析、驗證、格式化、移調

```text
mst parse FILE [--json] [--schema]
mst validate FILE [--json]                    有 error 時 exit 1
mst inspect FILE [--json]                     逐行校對報表：每小節拍數、音↔字配對、和弦落在第幾拍（對照原圖用；見 .claude/skills/mst-ocr）
mst fmt FILE [--upgrade] [-i] [-o OUT] [--json]
mst transpose FILE (-k KEY | -s N) [--capo N] [--mode shape|raise] [-o OUT] [--json]
```

```bash
mst parse tests/fixtures/songs/morning-path-staff.mst
#  晨光小路  key=D  time=4/4  tempo=76  format=v1
#    [Verse] 行數 2  小節 9 ...
mst parse song.mst --json --schema > song.json      # 同時用 schemas/song.schema.json 驗證
mst validate tests/fixtures/songs/little-river-jianpu.mst
#  error   第 15 行 [beats] 這行第 2 小節只有 3.5 拍（拍號 4/4）
mst fmt old.mst --upgrade -i                         # 加上 mst: 2 並正規化（註解、# ✓ 都保留）
mst transpose song.mst -k E -o song-E.mst            # 依調名
mst transpose song.mst -s -2 --capo 2 --mode shape   # 降兩個半音並標 capo 2
```

## 和弦

```text
mst chords suggest FILE [--section S] [--style worship|pop|jazz|folk] [--all-chromatic] [--json]
mst chords apply FILE --op JSON [--op JSON ...] [-o OUT | -i] [--json]
mst chords simplify FILE [--known "C G Am F" | --known c_6p2] [--level basic|triad] [--no-capo] [-o OUT] [--json]
mst chords capo FILE [--prefer-open] [--json]
mst chords analyze FILE [--json]
mst patterns list [--time 4/4] [--kind all|strum|arp] [--json]
```

```bash
mst chords suggest tests/fixtures/songs/vineyard-guitar.mst
#  [D] ×8
#      → Dadd9      更開闊、現代（主和弦最常用的美化）
#  過渡和弦：
#    G → [D/F#] → Em  ×1（放得下 1）  IV → I/3 → ii：低音 4→3→2
mst chords apply song.mst --op '{"op":"replace","from":"G","to":"Gmaj7"}' -i
mst chords apply song.mst --op '{"op":"passing","from":"D","to":"G","insert":"D/F#"}'
mst chords apply song.mst --op '{"op":"progression","section":1,"spec":"1 5 6m 4"}'
mst chords simplify song.mst --known "G C D Em Am"   # 只用我會的和弦（必要時建議 capo）
mst chords capo tests/fixtures/songs/little-river-jianpu.mst   # capo 3：彈 C 調手型 ...
mst chords analyze song.mst                          # 級數、功能（在家／出門／想回家）、調性偵測、旋律衝突
```
`--known` 預設組：`c_6p2`（C 調 6＋2）、`g_6p2`、`open8`、`g_family`、`learn_c`。`--style` 目前只記錄，不影響結果。

## 輸出

```text
mst render FILE --view staff|jianpu|chart|arp|piano|tab|pianofull|bass -o out.html|out.png|out.pdf [--key K] [--capo N]
mst export midi FILE -o out.mid [--key K] [--bpm N] [--no-click] [--no-repeats]
mst export wav FILE                       （說明：WAV 由瀏覽器練習模式匯出）
```
- `.html`：單檔離線頁（與網頁「匯出 HTML」同格式）。
- `-k`／`--key` 必須是調名（字母 A–G，可加 `#`／`b`，可加 `m`／`min`／`minor`／`maj`／`major`），例 `E`、`F#m`、`Bb`；`H`、`Zm`、`xyz` 這類會 exit 2（不再默默當成 C）。transpose／render／export midi 皆同。
- `.png`／`.pdf`：需要 Playwright（`.venv\Scripts\pip install playwright` 後 `python -m playwright install chromium`）；沒有時會改寫出 `.html` 並 exit 3。

## AI

```text
mst ocr IMAGE... [--mode whole|strips] [--hint TEXT] [--model M] [--provider P] [-o out.mst] [--json]
mst ai compose "描述" [--provider P] [--model M] [-o out.mst] [--json]
mst ai fix FILE "指示" [--provider P] [--model M] [-o OUT | -i] [--json]
mst ai providers [--json]
mst tools-manifest [--format openai|anthropic|mcp]
```

```bash
mst ai providers
#  * claude_login    不可用  圖片✓  pip install git+https://github.com/ChouYangEn/ClaudeLogin ...
#    echo            可用    圖片✓  測試用假 provider（固定輸出）
mst ocr p1.jpg p2.jpg --hint "簡譜，1=E" -o song.mst            # 多張＝同一首歌的連續頁
mst ocr score.png --mode strips --provider anthropic_api --json
mst ai compose "G 大調 4/4 的敬拜短歌，主歌副歌各 8 小節" -o new.mst
mst ai fix song.mst "副歌第二行改成 C D Em" -i                    # # ✓ 鎖定行不會被改
mst tools-manifest --format mcp > tools.json                      # 給 AI agent 的工具描述
```

## 曲庫與資料

```text
mst lib list | get ID [-o OUT] | add FILE [--id ID] | rm ID | search QUERY     （皆可 --json）
                                                    （ID slugify 後為空，例 ".."、"!!!"：exit 2）
mst data show chords|patterns|subst|progressions|theory [--grep X] [--json]
mst data add-chord "Bm7 = x24232 f=x13121 [b=1]"
mst serve [--port N] [--host H] [--no-browser]
```

歌曲包 `.mstz`（一首歌的內容＋排版＋原稿圖片，ZIP；格式見 MST-SPEC §14）：

```text
mst lib export ID [-o OUT.mstz]          曲庫的一首 → .mstz（預設 <id>.mstz）
mst lib import FILE.mstz|FILE.mst         匯入成曲庫新的一首；id 被占用就換新 id（-2、-3），不覆蓋；壞包 exit 1
mst pack ID|FOLDER [-o OUT.mstz]          曲庫 id 或歌曲資料夾（含 content.mst）→ .mstz；同樣的資料打包結果位元組相同
mst unpack FILE.mstz [--to DIR] [--force] 驗證（路徑、sha256、格式、大小上限）後解成歌曲資料夾（預設 FILE 旁同名資料夾；
                                          資料夾已存在且不是空的要 --force）；不安全／壞掉的包 exit 1、什麼都不寫
```

`mst lib path [--json]` 顯示曲庫實際所在（預設 `{documents}/MuSheefacT/library`，即「文件」資料夾；`config paths.library` 可改）；`mst lib list` 第一行也會印出位置。

## 更新與資料調整

```text
mst update                      顯示目前版本與更新方式（不會自己跑 git）
mst update --check [--force]    查 GitHub 有沒有新版本（快取 update.interval_hours；--force 立刻重查）
mst migrate [--dry-run] [--status] [--store library|config]
                                資料調整器：搬移舊 data/library、把曲庫 index.json 與 config.local.json 升到目前格式；
                                先備份到 <paths.cache>/backups/<UTC 時間>/，任何一步失敗就還原；exit 1 = 有失敗（已還原）
mst upgrade FILE [-i | -o OUT] [--normalize]
                                舊格式（v1／沒有 mst: 行／mst: 1）→ v2；-i 改寫原檔並留 FILE.bak；
                                升級會讓解析結果不同時拒絕並列出差異（exit 1）
```

```bash
mst update --check              # 目前版本 0.2.0 / 最新版本 0.2.0（來源：source）/ 已經是最新版本。
mst migrate --dry-run           # （試跑）library v2→v3：曲庫改成每首一個資料夾… 列出每首會改什麼
mst migrate --status            # library: v2 / 目前 v3（待調整 1 步）；config: —（沒有資料）/ 目前 v2
mst upgrade old.mst -i          # 已升級 old.mst（原檔備份 old.mst.bak）
```

```bash
mst lib add song.mst            # 已存入 葡萄園的午後（id 由 id:／title: 產生；重複時加 -2、-3）
mst lib search 樹蔭
mst data show chords --grep Bm7
mst data add-chord "Cadd9 = x32033"   # 寫進 data/chords.json
mst serve --port 5010 --no-browser
```
