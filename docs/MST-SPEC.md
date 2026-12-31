# MST 格式規格 v2（Music Sheet Artifact，副檔名 `.mst`）

> MuSheefacT 的核心檔案格式。**v2 向下相容 v1**：所有 v1 檔案（原 Mustisheet artifact 產出的 `.mst`）不改一字即可被 v2 解析器讀取；v1 規格原文保留在 `reference/artifact-src/spec/MUSTISHEET-SPEC-v1.md`。
>
> 本文件同時是：(1) 人寫譜的手冊；(2) 解析器／渲染器的契約；(3) AI 讀圖（OCR）與 AI 寫譜的 prompt 來源（`data/prompts/` 會直接引用本文件的章節）。

---

## 0. 設計原則

1. **一份文字，多種譜型**。同一個 `.mst` 可以渲染成：五線譜（lead sheet）、簡譜、吉他和弦譜（節拍格／流水）、吉他分散和弦 TAB、簡易和弦五線譜（鋼琴大譜表）；v2 再加上：**明寫 TAB**、**鋼琴左右手分譜**、**低音聲部**，並預留烏克麗麗、鼓譜。
2. **旋律用首調級數**（1–7），和弦用音名。換調只改 `key:`。
3. **資訊分層，有多少寫多少**。缺層的譜型自動停用，不會報錯。
4. **純文字、可 diff、可被 AI 讀寫**。所有結構都只用 ASCII 符號 + `#` 註解表示；不確定的地方用 `# ?` 標記、確認後用 `# ✓` 鎖定。
5. **所有「表格型知識」（和弦指法、刷法、替代規則…）都不在格式裡，也不在程式碼裡**，而在 `data/*.json`（見 §10）。

## 0.1 資訊分層與譜型對照

| 層 | 內容 | 寫法 | 需要此層的譜型 |
|---|---|---|---|
| L0 基本 | 歌名、調、拍號、速度、詞曲、版權 | header | 所有譜的標題區 |
| L1 和聲＋歌詞 | 和弦落點、歌詞、段落、反覆 | 和弦歌詞行 `[G]歌詞` 或旋律行內 `[G]` + `w:` | 吉他和弦譜、吉他分散譜、簡易和弦五線譜 |
| L2 旋律 | 音高、節奏、連音、三連音、裝飾音 | 旋律行 `\| 1 2 3_ 5 \|` | 五線譜、簡譜（L1 的和弦落點也因此精確） |
| L3 編曲 | 第二聲部 `v2:`、刷法 `strum:`、分散 `arp:`、自訂指法 `chord:` | 各自的行／header | 吉他細節、練習播放的伴奏 |
| L4 明寫聲部（v2 新增） | `tab:` 明寫六線譜、`rh:` `lh:` 鋼琴左右手、`bass:` 低音 | 各自的行 | 完整吉他 TAB、鋼琴譜、樂團譜 |

---

## 1. 檔案結構

```
mst: 2                      # 格式版本（v1 檔沒有這行；沒有就當 1）
title: 歌名
key: D
time: 4/4
tempo: 74

[Verse]
| [D] 1 1_ 2_ [A/C#] 3. 2_ | [Bm] 2_ 1_~ 1 - 0_ 5,_ |
w: 清晨的風吹過窗前，

[Chorus x2 @strum=D-DU-UDU]
...
```

- UTF-8，LF 或 CRLF 皆可；空行自由；`#` 開頭整行是註解。
- **行尾註解**：`... # 說明`（`#` 前要有空白；`#4` 這種升記號不是註解）。
- **標記型註解**（工具會解讀）：
  - `# ? 原因` → 待確認（驗證模式列出、譜上塗黃）。整行寫在上一行＝標下一行；行尾＝標該行。
  - `# ✓` → 整行已確認鎖定；`# ✓ 1 3` → 只鎖該行第 1、3 小節。鎖住的小節不可在譜上點改、不受歌詞重排影響。
  - `# @src image=1 line=3`（v2）→ 來源出處（OCR 產生；第幾張圖第幾行）。
  - `# @ai conf=0.72 model=...`（v2）→ AI 產生的信心值；驗證模式可依此排序。
- 順序：header → 段落。header 鍵一行一個 `鍵: 值`；遇到第一個 `[段名]` 之後就不再接受 header。

## 2. Header

### 2.1 v1 鍵（全部保留）

| 鍵 | 說明 | 例 |
|---|---|---|
| `title` / `subtitle` | 歌名／副標 | `title: 晨光小路` |
| `key` | 調。大調 `C D E F G A B` 加 `#`/`b`；小調加 `m`。小調的級數**仍以關係大調**記（`Am` 的 1 = C） | `key: D`、`key: F#m` |
| `time` | 拍號 | `time: 4/4`、`time: 6/8` |
| `tempo` | ♩= | `tempo: 74` |
| `mood` | 表情術語 | `mood: 充滿盼望地` |
| `composer` / `lyricist` / `arranger` | 作曲／作詞／編曲 | |
| `scripture` / `copyright` / `source` / `album` / `ccli` / `lang` | 經文、版權、來源、專輯、CCLI、歌詞語言 | |
| `capo` | Capo 格數。**唯一規則**：`key:` 與和弦＝譜上寫的、手按的；聽到的聲音＝key＋capo（例 `key: C` `capo: 2` → 按 C 指型，聽起來 D） | `capo: 2` |
| `chord` | 自訂指法（可多行）：`名稱 = 六弦格數(低→高, x=不彈) [f=指法] [b=起始格]` | `chord: Bm7 = x24232 f=x13121` |
| `strum` | 刷法：`D`下 `U`上 `B`根音 `b`第二低音 `X`切音 `-`不彈；8 格=8 beat、16 格=16 beat | `strum: B-DU-UDU` |
| `arp` | 分散指法：`T`拇指根音 `t`第二低音 `1 2 3`=第 3、2、1 弦 `P`=T+3 同時 `-`不撥 | `arp: T1213121` |

### 2.2 v2 新增鍵

| 鍵 | 說明 | 例 |
|---|---|---|
| `mst` | 格式版本 | `mst: 2` |
| `id` | 穩定識別碼（曲庫、CLI 用；省略則由 title 產生 slug） | `id: morning-path` |
| `views` | 建議的預設譜型清單（第一個是開檔預設）。值：`staff` `jianpu` `chart` `arp` `piano` `tab` `pianofull` `bass` | `views: staff, jianpu` |
| `instrument` | 預設撥弦樂器：`guitar`（預設）`ukulele` `bass` | `instrument: ukulele` |
| `tuning` | 弦的音名，低→高；決定 TAB 弦數與 `chord:` 指法的弦數 | `tuning: D A D G A D`、`tuning: G4 C4 E4 A4` |
| `capo-mode` | **已停用**（不再讀取）。舊檔的 `capo-mode: shape` 在 App 開啟時自動轉換：整份往下移 capo 格、刪掉這行，聽起來不變 | — |
| `swing` | 播放用：八分音符搖擺比例 0–1（0.5 = 直） | `swing: 0.67` |
| `transpose-display` | 顯示用預設移調（半音數；不改檔案內容） | `transpose-display: -2` |
| `tags` | 逗號分隔標籤（曲庫搜尋） | `tags: 敬拜, 慢歌` |
| `chord` 擴充 | 指法可指定樂器：`chord: G = 0232 @uke` | |

未知的 `鍵: 值` 一律保留在 `meta.extra`，不報錯、重新輸出時原樣寫回。

## 3. 段落

`[段名]` 單獨一行。可加重複次數 `[Chorus x2]`。

**v2 屬性**：段名後接 `@鍵=值`（空白分隔），覆蓋 header 中同名設定，只在此段生效：

```
[Bridge x2 @key=E @tempo=84 @strum=B-DU-UDU @view=chart]
```

可用屬性：`key` `time` `tempo` `strum` `arp` `capo` `view` `swing`。

**段落引用（v2）**：單獨一行 `>> 段名 [xN]`，表示「此處重複演奏（並在譜上縮印）那一段」。播放器會展開；渲染器印一行「→ Chorus ×2」。

```
>> Chorus x2
```

## 4. 旋律行（含 `|` 的行，且不是以 `名稱:` 開頭的其他行）

### 4.1 小節線
`|` 一般、`||` 段尾雙線、`|]` 終止線、`|:` 反覆開始、`:|` 反覆結束、`:|:` 結束並開始。行首 `|` 可省略；行尾建議寫。

### 4.2 音符 token（空白分隔）

```
[升降][音級][八度][時值][附點][裝飾][連結]
```

| 部分 | 寫法 |
|---|---|
| 升降 | `#` 升、`b` 降，放最前：`#4` `b7` |
| 音級 | `1`–`7`；`0` 休止符 |
| 八度 | `'` 高八度（可疊）、`,` 低八度（可疊）：`1'` `5,` `1''` |
| 時值 | 不寫 = 四分；`_` 八分；`__` 十六分；`___` 三十二分 |
| 附點 | `.` 放時值後：`5.`、`3_.`；`..` 雙附點 |
| 延長 | 單獨 `-` = 把前一個音延長一個四分拍：`1 - -` = 三拍；`1 - - -` = 全音符 |
| 連結線 | `~` 放最後 = 與下一個同音相連（tie）：`1'_~ 1'`；可接在 `-` 後：`5 -~ 5_` |
| **裝飾（v2）** | `!` 斷奏（staccato）、`*` 重音（accent）、`^` 延音記號（fermata）：`5!` `1*` `1^`。放在連結線 `~` 之前 |

- 和弦落在長音中間：`[D] 3 - [Em7] - [D/F#] 0`。同一音上兩個和弦連寫：`[Em7] [D/F#] 0`（程式平均分配位置）。
- 小節開頭直接 `-` = 延續上一小節最後一個音（跨小節連音）。
- 休止符可加時值：`0` `0_` `0 -` `0 - - -`。
- **弱起**：第一小節拍數不足直接照寫，程式視為 pickup。

### 4.3 其他 token

| token | 意義 |
|---|---|
| `(` … `)` | 圓滑線（slur）；括號內的音共用一個歌詞字 |
| `{3 a b c}` | 連音：3 個 token 塞進 2 個的時值；`{5:4 ...}` 自訂比例 |
| `5_=` `5_;` **(v2)** | 手動符槓：音符最後加 `=` = 和下一個音連成一條符槓；加 `;` = 符槓在這個音後面斷開。沒寫就自動照拍子分組（同一拍內的八分、十六分連在一起；6/8 等複拍子以附點四分為一組）。只影響五線譜外觀，不影響拍數與播放 |
| `{g 5_ 6_}` **(v2)** | 裝飾音群（grace notes）：不占拍，附在下一個音前 |
| `1+3+5` **(v2)** | 疊音／和音（stacked notes）：同時發聲，`+` 連接，時值寫在最後一個：`1+3+5_` 。每個音可帶自己的八度與升降：`5,+1+3` |
| `/` | 節奏斜線（只有和弦沒旋律）：`[D] / / / /` |
| `x` | 切音／悶音（無音高的節奏記號） |
| `[G]` `[A/C#]` `[Em7(C)]` `[N.C.]` | 和弦，放在它落下的音前面。`(C)` = 原譜另一版本的替代寫法。`N.C.` 無和弦 |
| `[(G)]` **(v2)** | 可省略的和弦（括號顯示；播放時照彈） |
| `<Fine>` `<D.S.>` `<D.C.>` `<D.S. al Fine>` `<D.S. al Coda>` `<To Coda>` `<Coda>` `<Segno>` `<To Chorus>` `<rit.>` `<a tempo>` | 指示文字。播放器認得前 9 個（結構記號），其餘只顯示 |
| `<1.>` `<2.>` `<1.2.>` | 反覆房號，放在房子第一小節的第一個音前。**沒寫 `:|` 的房子自動延伸到下一個 `:|`**（第一房通常有好幾小節，只寫一次）；最後一房若有多小節，在每小節都寫同一個 `<2.>`，會畫成一個房子 |
| `<2/4>` `<3/4>` `<6/8>` | 中途換拍號 |
| `<8va>` `<8vb>` … `<loco>` | 八度線；音符寫**實際發聲**音高 |
| `<p>` `<mp>` `<mf>` `<f>` `<ff>` `<cresc>` `<dim>` **(v2)** | 力度；顯示＋播放力度 |
| `<breath>` **(v2)** | 換氣記號 |
| `<=80>` **(v2)** | 中途換速度（♩=80） |

只有和弦、整小節無旋律時可只寫和弦：`| [Bm7] | [G] | [D] | [A] |`（視為整小節刷奏）。

### 4.4 歌詞行 `w:`

- 緊接旋律行之後；多行 = 多段歌詞疊在同一旋律下（`w:` `w:` 或 `w1:` `w2:`）。
- **一字一音**；中文每字一音；英文一詞一音、音節用 `-` 分：`Ho-ly`。
- 標點黏前一字，不佔音。
- 不佔歌詞的音：休止符、被 `~` 連過來的音、`( )` 內第二個以後的音。
- `放+手` = 一個音唱兩字；`=心` = 強制在連音上唱字；單獨 `-` = 延續前字（melisma）；單獨 `_` = 此音無字。
- **`wt:`（v2）** 翻譯／對照行：不對音、整行斜體顯示在該行歌詞下方（例如中英對照）。
- 字數少於音：後面的音沒字；字數多於音：警告（`歌詞比音符多 N 個字`）。

### 4.5 第二聲部 `v2:` … `v9:` 與其歌詞 `v2w:`

同旋律行語法，小節數需對齊主旋律。五線譜以符桿方向區分、簡譜小字顯示在主旋律下。v1 只有 `v2`；v2 允許到 `v9`。

## 5. 和弦歌詞行（沒有 `|`、含 `[和弦]`）

ChordPro 寫法，和弦放在它上方那個字之前：

```
[Verse A]
午後的[D]陽光灑在[A/C#]葡萄園[G/B]裡 [D/A]
```

- 行尾和弦（後面沒字）照寫。只有和弦沒歌詞：`[D] [A/C#] [G] [D]`。
- 這種行只有 L1 資訊：五線譜／簡譜視圖不顯示旋律、吉他譜與簡易和弦五線譜正常。
- **v2：** 可用 `|` 在和弦歌詞行內標小節（`[D]午後 | [A/C#]的陽光`）。判斷規則：行內有 `|` 但沒有任何音符 token（1–7、0、-、/）→ 仍視為和弦歌詞行（有小節提示）。

## 6. 文字行

不含 `|`、不含 `[…]`、不是 `名稱:` 的行 = 說明文字（斜體顯示）。

## 7. 明寫聲部（v2 新增）

這些行都緊跟在它所屬的旋律行（與其 `w:`）之後，小節數與主旋律對齊；若該段沒有旋律，可獨立存在（此時自己帶小節線）。

### 7.1 `tab:` 明寫六線譜

```
| [G] 3 - 2 1 | [D] ... |
w: ...
tab: | 6:3_ 4:0_ 3:0_ 2:0_ 3:0_ 4:0_ 6:3+1:3 - |
```

- token：`弦:格[時值][附點][技法][~]`。弦 1 = 最高音弦（吉他 1 弦 = 高音 E）；弦數由 `tuning:` 決定（預設 6）。
- 同時撥多弦用 `+`：`6:3+1:3`。`-` 延長、`0`/`r` 休止、`x:弦` 悶音（`x:5`）。
- 技法後綴：`h` 滑向下一音（hammer-on）、`p`（pull-off）、`/` 上滑、`\` 下滑、`b` 推弦、`v` 顫音。例：`3:5h 3:7`。
- 有 `tab:` 的段落，吉他分散譜（arp view）會**優先畫明寫 TAB**而不是由 `arp:` 型自動產生。

### 7.2 `rh:` / `lh:` 鋼琴右手／左手

```
rh: | 1+3+5 - 2+4+6 - |
lh: | 1, - 5,, - |
```

- 同旋律 token 語法（級數＋八度），疊音用 `+`。`lh:` 預設落在低音譜表。
- 有 `rh:`/`lh:` 時，`piano` 視圖畫明寫聲部而不是自動配置的和弦塊；`pianofull` 視圖 = 主旋律（高音譜表）＋ `lh:`（低音譜表）。

### 7.3 `bass:` 低音聲部

同旋律 token 語法；`bass` 視圖畫低音譜表或 4 弦 TAB（`instrument: bass` 時）。

### 7.4 `strum:` / `arp:` 行內覆蓋

旋律行之後可放一行 `strum: D-DU-UDU` 或 `arp: T1213121`，只對這一行生效（優先於段落屬性與 header）。

### 7.5 預留

`drum:`（鼓譜）、`uke:`（烏克麗麗專用指法）保留為合法行名；v2 解析器會保存原文（`line.type = 'raw'`）但不渲染。

## 8. 伴奏型規則（刷法／分散）

- 刷法以**一小節**為單位循環；格數 = 拍數 × 每拍格數（4/4：8 或 16；3/4：6 或 12；6/8：6 = 每八分音符一格）。
- 分散指法同樣以一小節為單位；一小節有多個和弦時，每個和弦只拿到它所占拍數的格子，並且**從 `T` 重新開始**：2 拍 → `T121`、1.5 拍 → `T12`、1 拍 → `T1`。弱起小節從 `T` 開始；刷法弱起則取樣式尾段。
- `T` = 和弦指法中最低的有聲弦；`t` = 次低有聲弦（6 弦根音的和弦 → 第 4 弦）；`1 2 3` = 第 3、2、1 弦；`P` = `T`+`3` 同時。
- 吉他分散譜（arp view）與播放器共用同一個切片演算法（`patterns.slice_for_chord` / `arp_bar_steps`）。

## 9. 解析結果（Song 模型）

解析器（Python `mst.parser` 與 JS `parser.js`）輸出**同一個 JSON 形狀**，正式 JSON Schema 在 `schemas/song.schema.json`。要點：

```
Song {
  format: 1|2, meta: {title, key, time, tempo, ..., chords: {name: Voicing}, extra: {}},
  key: Key{tonic, mode, pc, name, relMajor, useFlats}, time: {num, den},
  sections: [Section{name, repeat, attrs: {}, lines: [Line]}],
  warnings: [{line, msg, mi?}], issues: [{line, text, kind: 'uncertain', a, b}],
  notesCount
}
Line = Melody{type:'melody', src, measures:[Measure], lyrics:[Verse], voices:{v2:Melody,...}, tab?: TabLine, rh?, lh?, bass?, strum?, arp?, locked?, uncertain?}
     | ChordLyric{type:'chordlyric', src, segments:[{chord, text, src, textSrc}]}
     | Text{type:'text', src, text} | Ref{type:'ref', section, repeat} | Raw{type:'raw', name, text}
Measure {notes:[Note], chords:[ChordEvent{name, tick, parsed, atEnd?, src}], directions:[{text, tick, atEnd}], volta, barStart, barEnd, time, ticks, timeChange?, src, locked?}
Note {kind:'note'|'rest'|'slash'|'x', degree, acc, oct, head, ext, dots, underscores, tick, ticks, tie, tiedFrom, slurStart, slurCont, slurEnd, tuplet?, grace?, stacked?: [Pitch], artic?: ['staccato'|'accent'|'fermata'], lyric:[{text, ext?, empty?, src}], src:{ln,a,b,bExt?}}
```

- 時間單位：**tick，四分音符 = 48**。
- 每個 token 都帶 `src = {ln, a, b}`（0-based 行號、字元起訖），讓編輯器可以「點譜改文字」、讓 CLI 可以精準改寫。
- 解析器**永不丟例外**：壞 token 進 `warnings` 並以休止符佔位。

## 10. 資料檔（不寫死在程式裡）

| 檔案 | 內容 | 來源／擁有者 |
|---|---|---|
| `data/theory.json` | 和弦品質→音程、品質別名、調號升降數、音名拼法 | 自 reference 抽出 |
| `data/chords.json` | 吉他指法庫、E/A 型模板、根音格；可擴充其他 `instrument` 區塊 | 自 reference 抽出；使用者可加 |
| `data/patterns.json` | 刷法與分散指法清單（含名稱、拍號、每拍格數、重音位置、速度範圍） | 自 reference 抽出 |
| `data/subst_rules.json` | 和弦替代規則（依級數）、過渡和弦規則 | 自 reference 抽出 + `docs/research/chord-features.md` |
| `data/progressions.json` | 常見進行模板（級數寫法） | 自 reference 抽出 |
| `data/prompts/*.md` | AI 讀圖、AI 寫譜、AI 修譜的 prompt（引用本 spec 章節） | 本專案 |
| `data/examples/*.mst` + `index.json` | 內建譜例（公開版只放公領域歌曲；目前是空清單）；`data/examples/local/` 是不進版控的本機譜例，格式相同 | 本專案 |
| `config.default.json` → `config.local.json` | 連接埠、資料夾、AI provider 選擇、模型名稱、字型 | 本專案（local 不進版控） |

## 11. 給 AI 的規則（讀圖 → .mst；寫譜；修譜）

讀圖規則延續 v1 §9（通用、五線譜、簡譜、吉他譜三節），加上：

- 每一行輸出都在行尾加 `# @src image=<第幾張> line=<第幾行>`；不確定處照舊用 `# ? 原因`（兩者可並存：`# ? 原因 @src image=1 line=2`）。
- 第一行輸出 `mst: 2`。
- 看到明寫 TAB → 用 `tab:` 行；看到鋼琴左手 → `lh:`；看到和聲聲部 → `v2:`。看不到就不要編。
- 吉他譜頂部有 Capo 標示 → `capo:`。`key:` 與和弦**照譜上寫的（手按的指型）**，聲音自動＝key＋capo；不要寫 `capo-mode`。
- 每小節拍數加總必須等於拍號（弱起首尾小節除外）；輸出前自我檢查一次並修正，不要留下拍數錯誤讓人工收。

寫譜／修譜（AI 由 CLI 呼叫）：只回傳 ```mst 圍欄內的完整檔案；保留所有 `# ✓` 鎖定行原文不動；對修改過的行加 `# @ai` 註解。

## 12. 版本與相容

- 沒有 `mst:` 行 → v1，v2 解析器以相同語意讀取；輸出時可選擇升級為 v2（加 `mst: 2`，其餘不變）。
- v2 新 token（`+` 疊音、`{g}`、`!*^`、`tab:`、`rh:`、`lh:`、`bass:`、`wt:`、`>>`、`@屬性`、`[(G)]`、`<p>`…）在 v1 工具中會變成警告或文字行，不會崩潰。
- 未來 v3 若破壞相容會改 `mst: 3`；解析器對未知版本仍以最新規則嘗試解析並警告。

## 13. 完整範例（v2）

```
mst: 2
title: 晨光小路
subtitle: Morning Path
key: D
time: 4/4
tempo: 74
views: staff, chart
strum: B-DU-UDU
chord: G/A = x00003

[Intro @view=arp]
|: [D] 3'_. 2'__~ 2'_ 1'_~ 1' 5_ 6_ | [G] 1'_. 7__ 6_ 5_~ 5 - | [Em7] 6_. 5__ 4_ 3_~ 3_ 2_ 3_ 5_ | [A] 2_. 3__~ 3_ 2_~ 2 0 ||
arp: T1213121

[Verse]
| [D] 1 1_ 2_ 3. 2_ | [A/C#] 2_ 1_~ 1 - 0_ 5,_ | [Bm] 6, 1_ 2_ [G] 3_ 2_ 1_ 2_~ | [A] 2 - - 0 |   # @src image=1 line=2
w: 清晨的風吹 過窗前， 輕輕地喚醒小路
wt: Morning wind across the window, softly waking up the road
lh: | 1,, - 6,, - | 5,, - - - | 6,, - 5,, - | 5,, - - - |

[Chorus x2 @tempo=78]
| [G] 5_ 3_ 2__ 3__ 5_~ 5 6_ 5_ | [D/F#] 3_ 2_ 1__ 2__ ( 3_ 2 ) 1_ 2_ | [Em7] 3_ 2_ 1_ 6,_~ 6, 5,_ 6,_ | [A] 1_ 2_ ( 3_ 2__ 1__~ ) [D] 1^ - <Fine> :|
w: 走在晨光小路上， 心中有歌在飛揚， 不怕風雨多長， 向前行。

[Bridge]
| [G] 5_ 5_ 6_ ( 5_ 4 - | [D/F#] 3 - ) 0_ 1_ 2_ 3_~ | [Em7] 3_ 2.~ 2_ 1_ 2_ 3_~ | [A] 3_ 2 1_ [A7] 1_ 7,. |
w: 風在唱歌， 我也唱， 唱給天聽， 啦啦啦啦，
v2: | 0 - 2'_ 2'_ 5_ 2'_ |
v2w: (風在唱歌)
tab: | 6:3_ 4:0_ 3:0_ 2:0_ 1:3_ 2:0_ 3:0_ 4:0_ | 6:2_ 4:0_ 3:2_ 2:3_ 1:2_ 2:3_ 3:2_ 4:0_ |

>> Chorus x2
```

## 14. 歌曲包 `.mstz`（MuSheefacT song package）

`.mst` 永遠是純文字（讀圖輸出、CLI、編輯器、內建譜例都一樣）。**歌曲包**是把「一首歌的全部」裝在一起的容器，用在曲庫存檔與分享。一首歌分三層：

1. **原稿圖片**（`images/`）：讀圖時的頁面，存進來後不再改。
2. **校正後的內容**（`content.mst`）：就是一份 `.mst`；它自己的換行＝「**原稿排版**」（對應原稿圖片的一行一行）。
3. **排版方案**（`layouts.json`）：具名的排版（例「一頁版」「大字版」）：密度、哪些小節開新的一行、哪裡換頁、縮到幾頁、行距。

**內容與排版完全分開**：套用或修改排版**永遠不改** `content.mst`；改內容也不會動排版——排版記下做它時的內容指紋 `based_on_sha`，內容改過就看得出它可能對不上。

### 14.1 容器

- 標準 ZIP（只用 STORED／DEFLATE 兩種壓縮法；不加密、不分割、不設密碼）。副檔名 `.mstz`，下載時 `Content-Type: application/zip`。
- **文字條目（`manifest.json`、`content.mst`、`layouts.json`）一律 DEFLATE**，所以用記事本打開看不到文字（像 `.docx`）；圖片本來就是壓縮格式，用 STORED。
- 條目路徑：`/` 分隔、相對、UTF-8。寫出時時間戳記固定取 `manifest.updated`，同一份資料打包兩次位元組相同。

| 條目 | 必要 | 內容 |
|---|---|---|
| `manifest.json` | 是（寫在第一個） | 見 §14.2 |
| `content.mst` | 是 | UTF-8 的 MST 文字，**位元組原樣**（不正規化換行、不加 BOM） |
| `layouts.json` | 是（讀取時缺 = 空清單） | 見 §14.3 |
| `images/<NN>-<名稱>.<png\|jpg\|jpeg\|webp\|gif>` | 否 | 原稿頁面，`NN` 兩位數頁序；名稱只含字母、數字、文字、`-`、`_`、`.` |

**讀取時一律拒絕整包**（錯誤訊息說明原因）：不是 ZIP；有加密條目；用了 STORED／DEFLATE 以外的壓縮法；危險路徑（絕對路徑、`..`、`\`、磁碟代號 `C:`、控制字元）；重複條目；`manifest.json` 不是 JSON 物件、`format` 不對、`version` 不是正整數或大於目前支援（→「這是較新版本的歌曲包，請更新 MuSheefacT」）；缺 `content.mst`；`images/` 底下有 `files` 沒列到的圖，或任何 sha256 不符；`content.mst` 不是 UTF-8；圖片不是 PNG／JPEG／GIF／WebP；`layouts.json` 不合 §14.3；超過大小上限。**不認得但路徑安全的條目**會被忽略、不會解開（回報在 `ignored`）。

大小上限（`config.default.json` 的 `library.package`）：`max_mb`（整包檔案大小，60）、`max_unpacked_mb`（解開後總大小，200；**解壓時實際計數，不信任 ZIP 標頭**，防 zip bomb）、`max_files`（條目數，300）。

### 14.2 `manifest.json`

```json
{
  "format": "musheefact-song",
  "version": 1,
  "id": "my-song",
  "title": "我的歌",
  "key": "E",
  "created": 1796880000,
  "updated": 1796901348,
  "app_version": "0.2.0",
  "active_layout": null,
  "verified": {"at": 1796901346, "sha": "141a585b6794"},
  "images": ["01-page1.png"],
  "files": {
    "content.mst": "<sha256 hex>",
    "layouts.json": "<sha256 hex>",
    "images/01-page1.png": "<sha256 hex>"
  }
}
```

| 欄位 | 型別 | 說明 |
|---|---|---|
| `format` | `"musheefact-song"` | 固定字串 |
| `version` | 整數 | 歌曲包格式版本，目前 **1**；讀到更大的版本 → 拒絕 |
| `id` | 字串 | 曲庫 id（slug：小寫字母數字、文字、`-`）。匯入時已被占用 → 改用新 id（`<id>-2`…），不覆蓋既有的歌 |
| `title`、`key` | 字串 | 顯示用快取（取自 `content.mst`；**權威來源永遠是 `content.mst`**） |
| `created`、`updated` | 整數 | UTC Unix 秒 |
| `app_version` | 字串 | 寫出這份資料的 MuSheefacT 版本（`mst.__version__`） |
| `active_layout` | `null` 或字串 | 目前選用的排版名稱；`null` ＝ 照原稿排版（`content.mst` 的換行）。指向不存在的名稱 → 當成 `null` |
| `verified` | `null` 或物件 | 人工檢查通過：`{at: 秒, sha: 12 碼內容指紋 \| null, note?: 字串}`；`sha` 是 `sha1(content.mst 的 UTF-8)` 的前 12 個十六進位字元（＝曲庫 `index.json` 的 `sha`）；與目前內容不同 ＝「確認後有修改」 |
| `images` | 字串陣列 | 原稿圖片的頁序（檔名，不含 `images/`） |
| `files` | 物件 | 每個條目（`manifest.json` 自己除外）的 **sha256（小寫十六進位）**；讀取時逐一核對 |

不認得的欄位：讀取時保留、寫回時原樣帶著。

### 14.3 `layouts.json`（排版方案）

```json
{
  "version": 1,
  "layouts": [
    {"name": "一頁版", "density": "auto", "fit": {"pages": 1}, "breaks": [], "page_breaks": [], "spacing": {},
     "based_on_sha": "<content.mst 的 sha256>", "measures": 59},
    {"name": "大字版", "density": 0.95, "fit": null, "breaks": [1, 5, 9, 13, 17], "page_breaks": [3],
     "spacing": {"marginTop": 36, "sectionGap": 4}, "based_on_sha": "<content.mst 的 sha256>", "measures": 20}
  ]
}
```

| 欄位 | 必要 | 型別與規則 | 意思 |
|---|---|---|---|
| `version` | 是 | 整數，目前 **1** | `layouts.json` 自己的格式版本；較新 → 拒絕 |
| `layouts` | 是 | 陣列，可為空（最多 `library.layouts.max_layouts` = 20 個） | 空 ＝ 只有原稿排版 |
| `name` | 是 | 字串，去掉前後空白後 1–40 字，清單內不重複（介面另外保留「原稿排版」） | 顯示名稱，也是 `active_layout` 指的鍵 |
| `density` | 否（預設 `"auto"`） | `"auto"` 或數字 `0.3`–`2.0`（`library.layouts.density_min/max`） | 五線譜類視圖的譜面縮放（同「密度」選單：0.95 寬鬆、0.85 標準、0.72 緊湊、0.65 很緊湊）；`auto` ＝ 每一行都排得下的最寬鬆比例。簡譜、和弦譜沒有密度（忽略） |
| `fit` | 否（預設 `null`） | `null` 或 `{"pages": 正整數}` | 縮到 N 頁內：每次畫都重新找密度與行距（見下）；內容改了也會重新縮 |
| `breaks` | 否（預設 `[]`） | 由小到大、不重複的正整數 | **每一行開頭的小節號**（小節號規則見下）。第 1 小節永遠是行首，寫不寫都可以；`[]` ＝ 不指定、照寬度自動換行 |
| `page_breaks` | 否（預設 `[]`） | 由小到大、不重複的正整數 | **換頁**：從第幾行（0 起算，照 `breaks` 排出來的行，見下）開始新的一頁；0 沒有意義（忽略） |
| `spacing` | 否（預設 `{}`） | 物件，值是數字 | 垂直間距旋鈕（鍵名見下表）；不認得的鍵保留但不用 |
| `based_on_sha` | 否（預設 `null`） | sha256 小寫十六進位或 `null` | 做這個排版時內容的 sha256（UTF-8 文字；＝ `manifest.files["content.mst"]`，換行 CRLF／LF 視為相同）；與目前內容不同 → 介面提示「內容改過，排版需要檢查」 |
| `measures` | 否 | 正整數 | 參考用：做這個排版時的小節數（介面用來區分「小節數一樣，應該還對」與「小節數變了，換行可能錯位」） |

寫回時缺的欄位補上預設值；其他（不認得的）欄位保留。只有和弦歌詞行、沒有小節的歌，`breaks` 不適用（排版只用 `density`／`fit`／`spacing`）。

**小節號**：全曲從 1 起算，依解析結果（Song 模型）`sections[].lines[]` 裡旋律行（`type: "melody"`）的 `measures[]` 出現順序連續編號——跨段落、不展開反覆、`v2:`／`tab:`／`rh:`… 的小節不另算、`>>` 引用與和弦歌詞行沒有小節。Python `mst.songpkg.measure_index(song)` 與 JS `MstLayouts.measureIndex(song)` 是同一個規則（測試逐首比對）。

**怎麼畫（渲染器 `MstRender.render(song, {layout})`，永遠不改文字）**：

- **接行**：和「縮成一頁」同一個流程——連續的單純旋律行（沒有 v2／tab／rh／lh）接成一串，五線譜與簡譜也跨過段落標題（段落標題畫在該段開始的小節上方；其他視圖不跨段落）；條件：前一行沒有 `wt:` 翻譯、沒有溢出的歌詞。五線譜與簡譜裡，`@key` 換調的段落和歌詞段數不同的行也接得起來：行中換調處畫新調號（五線譜，含還原記號）與段落標題的「(Key X)」，每一小節用自己段落的調，歌詞列數取這一行裡最多的（0.3.7 起；其他視圖仍要歌詞段數相同）。然後**正好在 `breaks` 的小節開新的一行**。
- **固定換行**：不能接的地方一定換行，不管 `breaks` 有沒有寫：和弦歌詞行、說明文字、`>>`、有 v2／TAB／鋼琴譜的行（自己佔一行）、`wt:` 之後、歌詞溢出之後、（非五線譜／簡譜的視圖）段落開頭與歌詞段數不同的行。
- **放不下的行**：某一行在這個密度排不下（寬度模型或實際排版會溢出）→ 照寬度再切開（不重疊），並回報（介面說哪一行、差多少）。排版工具在套用前就先檢查，不會存下放不下的行。
- **換頁**：`page_breaks` 數的是照 `breaks` 排出來的行（含固定換行；放不下而被再切開的那一行仍算一行），那一行從新的一頁開始；超出行數的忽略。
- **內容改過**（`based_on_sha` 不同）：照樣畫；`breaks` 超過最後一小節的略過、`page_breaks` 超出的略過，不會出錯。
- **`fit`**：照「縮成一頁」的順序找改動最少的：每個密度（`density` 是數字 → 只用那個；`auto` → 寬鬆到很緊湊）先試原本的行距，再試三級較緊的行距，第一個在 N 頁內、而且每一行都排得下的就用；都不行 → 頁數最少、最接近 N 頁的。`fit` 時 `spacing` 不使用（由搜尋決定）；有 `breaks` 時照 `breaks` 換行，沒有就照寬度。

**`spacing` 鍵**（單位 px，A4 頁面 794 × 1123 px ≈ 每 mm 3.78 px；超出範圍的值會被夾到範圍內）：

| 鍵 | 意思 | 預設 | 範圍 |
|---|---|---|---|
| `marginTop`／`marginBottom` | 頁邊上／下 | 44／44 | 24–120／26–120 |
| `sectionGap` | 段落之間 | 8 | 2–60 |
| `headerPad` | 標頭（歌名、作者）下方 | 12 | 2–60 |
| `staffVerse`／`jpVerse` | 歌詞每段之間（五線譜／簡譜） | 16／18 | 14–40／16–40 |
| `labelRow` | 五線譜段落標題列 | 16 | 14–40 |
| `lyricGap` | 五線譜最低音到歌詞 | 14 | 11–40 |
| `lyricFloor` | 五線譜歌詞列的固定下限往上移 | 0 | 0–8 |
| `jpLyricUp` | 簡譜歌詞往上移 | 0 | 0–2 |
| `diagramGap` | 五線譜「和弦名＋按法圖」按法圖到和弦名 | 6 | 2–30 |
| `chordBandGap` | 「本首和弦圖」那一排按法圖下方（第一頁；最緊一級另外拿掉小標題） | 8 | 2–30 |
| `staffBottom`／`jpBottom` | 每個系統下方（五線譜／簡譜） | 8／10 | 8–40／10–40 |

**原稿排版**＝沒有選排版方案（`active_layout: null`）：照 `content.mst` 自己的換行畫（一行文字太寬時渲染器照舊拆成兩行），唯讀、永遠可以切回去。

### 14.4 曲庫裡的樣子（不壓縮）

曲庫（`paths.library`）每首歌是**一個資料夾**，內容與歌曲包完全相同、只是沒壓縮（讀寫快、壞一首不影響別首）：

```
<paths.library>/
  index.json                 # 快速索引（"schema": 3），可由各資料夾的 manifest 重建
  my-song/
    manifest.json
    content.mst
    layouts.json
    images/01-page1.png
```

`mst pack` / 匯出把資料夾壓成 `.mstz`；`mst unpack` / 匯入反過來。舊版曲庫（`<id>.mst` + `<id>.images/`）由資料調整器自動轉成資料夾（PLAN §11）。

### 14.5 匯入

- `.mst`（純文字）→ 曲庫新的一首：排版清單是空的、沒有圖片、未人工確認。
- `.mstz` → 依 §14.1–14.3 驗證 → id 被占用就換新 id；`verified`、`active_layout`、排版、圖片照包裡的內容。
