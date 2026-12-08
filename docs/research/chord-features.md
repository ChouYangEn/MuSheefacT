# 和弦調整與優化：功能表（研究稿）

> 狀態：研究稿，給接手工程師實作 `mst/subst.py`、`data/*.json` 和 `static/js/subst.js` 用。這份文件不含實作碼，只有規則、資料格式和少量虛擬碼。
> 日期：2026-12-08
> 讀過的輸入：
> - `reference/artifact-src/js/subst.js`（291 行，**既有**的和弦替代模組）
> - `reference/artifact-src/js/theory.js`（和弦解析、品質正規化、和弦音）
> - `reference/artifact-src/js/chords.js`（吉他指法 DB、E/A 型產生器）
> - `reference/artifact-src/js/piano.js`（`voiceRH` 的成本函數）
> - `reference/artifact-src/js/app.js` 第 821–905 行（替代面板 UI）、`edit.js` 第 617 行（和弦編輯列「更好聽的替代…」）
> - `reference/artifact-src/spec/MUSTISHEET-SPEC-v1.md`
> - 使用者的吉他網站 **「🎸 吉他和弦全書」**（https://chouyangen.github.io/apps/guitar/ ，頁尾標示 `版本 2026-12-02.2`，副標「節奏・和弦・進行・移調・分散・敬拜・音階 — 一句話看懂，想學深再點開」）。
>   **怎麼取得的：** 網頁轉文字的工具只拿得到外殼（154 字）。所以我用 curl 下載原始 HTML（365 KB、5051 行，所有 JS 都內嵌在頁面裡），直接讀裡面的資料結構和說明文字。下面寫「網站」時，引用的就是這份原始碼裡的常數名和段落標題（例如 `PROGRESSIONS`、`FLAVOR`、`<h2>換和弦為什麼會卡？</h2>`）。

---

## 0. 摘要

### 0.1 一句話

`subst.js` 已經有三塊：**單一和弦美化**（依級數給替代，附 `why`）、**過渡和弦**（9 條 from→to 插入規則）、**整段換進行**（10 個級數模板）。這份文件要做幾件事：把這三塊**資料化**（搬到 JSON）；**修正它在小調和調外和弦上的錯誤建議**；再補上旋律衝突檢查、調性偵測、簡化／我會的和弦、capo、吉他和鋼琴的指法最佳化、級數分析。用語和資料要和使用者自己的網站一致，例如「家／出門／想回家」、「轉位型／外加低音型」、「G 家族」、「sus 走法」、「6＋2 個和弦」。

### 0.2 既有（subst.js）完整清單

下面每一條在第 1 節功能表都標成「既有」。編號 `S-*` 在全文通用。

**(a) `alternatives(parsed, key)`：單一和弦替代**

`key` 以**關係大調**算級數（`degOf` 用 `key.relMajor.pc` 和 `MAJOR_STEPS=[0,2,4,5,7,9,11]`），所以 `key: Am` 的 Am 是 6 級。這和台灣簡譜習慣一致（spec 第 68 行）。

| 編號 | 觸發條件 | 給的替代（依序） | why（原文） |
|---|---|---|---|
| S-A1 | 有斜線低音 | 去掉低音 `X`；若是大三和弦，再給 `Xmaj7/低音` | 拿掉低音，回到基本和弦／加大七度，更柔 |
| S-A2 | 大三家族（`''`、add9、maj7、sus2、6），級數 1 | add9、maj7、sus2、I/3、I/5 | 更開闊、現代（主和弦最常用的美化）／柔和、帶爵士味／空靈、懸浮／低音在三音，之後接 IV 或 ii 很順／低音在五音，當作過門 |
| S-A3 | 同上，級數 4 | maj7、add9、m（iv）、6、ii m7 | IV 最常用的美化，柔而亮／更開闊／借用小調（IV→iv），解決回主和弦時特別動人／復古、溫暖／同功能替代（IV→ii7），低音往下走 |
| S-A4 | 同上，級數 5 | sus4、7、9、V/7、I/5 | 先懸念再解決：Vsus4 → V／更想回到主和弦（屬七）／爵士、R&B 味／低音在三音（如 G/B），往 I 或 vi 走最順／同低音的主和弦第二轉位（I/5），常在 V 之前 |
| S-A5 | 同上，其他級數（2、3、6、7 的大三＝調外） | add9、maj7、sus2 | 更開闊／更柔／空靈 |
| S-A6 | 小三家族（m、m7、m9、madd9、m11），級數 6 | m7、m9、madd9、IVmaj7、vi/5 | 更柔／更濃、現代／明亮一點的小和弦／同功能替代（vi→IVmaj7）／低音在五音（vi/5），接 IV 很順 |
| S-A7 | 同上，級數 2 | m7、m9、m11、IV | 更柔／更濃／現代敬拜常用的開放聲響／同功能替代（ii→IV） |
| S-A8 | 同上，級數 3 | m7、I/3 | 更柔／同功能、低音不變（iii→I/3），更明亮 |
| S-A9 | 同上，其他級數 | m7、m9 | 更柔／更濃 |
| S-A10 | 屬七家族（7、9、11、13、7sus4、9sus4、7b9、7#9、7#5） | 9、13、7sus4；級數 5 再加 sus4 | 爵士味／更豐富／先懸念再解決／去掉七音的懸念版 |
| S-A11 | sus4、7sus4 | 大三、7 | 解決回大三和弦（sus4 → 大）／解決到屬七 |
| S-A12 | dim | m7b5 | 半減七，比減三和弦柔和 |

**(b) `PASS`：過渡和弦（9 條，以關係大調級數比對 from→to）**

比對時把 dom 當 major；兩邊任一是斜線和弦就跳過。

| 編號 | from → to | 插入 | why（原文） |
|---|---|---|---|
| S-P1 | I → vi | V/7 | I → V/7 → vi：低音 1→7→6 一階一階往下 |
| S-P2 | I → vi | I/7 | I → I/7 → vi：低音 1→7→6（主和弦的轉位版） |
| S-P3 | I → IV | I/3 | I → I/3 → IV：低音 1→3→4 |
| S-P4 | V → I | V/7 | V → V/7 → I：低音 5→7→1 |
| S-P5 | IV → ii | I/3 | IV → I/3 → ii：低音 4→3→2 |
| S-P6 | vi → IV | vi/5 | vi → vi/5 → IV：低音 6→5→4 |
| S-P7 | iii → I | iii/2 | iii → iii/2 → I：低音 3→2→1 |
| S-P8 | IV → V | ♯IV°（dim） | IV → ♯IV° → V：低音半音爬上去 |
| S-P9 | vi → V | vi/5 | vi → vi/5 → V：低音先到 5 再換和弦 |

**(c) `PROGRESSIONS`：整段換進行（10 個，`spec` 用關係大調的 Nashville 寫法）**

`p1564` 1 5 6m 4（流行萬用）、`p1645` 1 6m 4 5（經典 50s）、`p6415` 6m 4 1 5（感傷）、`p4536` 4 5 3m 6m（日系抒情）、`p1454` 1 4 5 4（敬拜常用）、`p1573` 1 5/7 6m 5（低音下行）、`p2514` 2m7 5 1maj7 4maj7（爵士味）、`p1364` 1 3m 4 5（明亮）、`p6543` 6m 5 4 3m（下行）、`p1611` 1 6m 2m 5（回到主）。

**(d) 文字編輯操作**

這些操作保留字元位置，是就地編輯的基礎，移植時要保留。

- `replaceChord(text, from, to, all)`：只改內容行，跳過 header、`#` 註解、`w:`／`v2w:` 歌詞行。可以只換第一處，也可以全部換。
- `applyPassing(text, group)`：把過渡和弦插在原和弦的時值中間。和弦歌詞行切在該段字數一半；旋律行找原和弦時值一半之後的第一個音符邊界，優先選非休止符。剩下的時值不到 72 tick（1.5 拍，四分音符＝48）就放棄。從檔尾往前套，位置才不會跑掉。
- `progressionChords(key, spec)`：token 文法 `^([#b]?)([1-7])([^/]*)(?:/([#b]?)([1-7]))?$`。不符合的 token 當成和弦名照用。
- `planProgression(occs, names)`：把模板**依出現次數循環套上**。原本連續相同的和弦，換完仍保持相同。
- `sectionChords`、`applyPlan`：段落內的和弦，附 `src {ln,a,b}`，從後往前替換。

**(e) UI 整合**

- `app.js`「和弦替代」視窗：每個和弦有下拉選單和「套用」按鈕，`#optSubstAll` 切換全部或第一處。過渡和弦列出「插入」按鈕和處數。另有「整段實驗」（選段落＋模板，或自訂 `1 5 6m 4`／`F C Dm Bb`）、試聽 `experimentPlay`，以及復原堆疊 `substUndo`。
- `edit.js` 的和弦編輯列有「更好聽的替代…」下拉選單，呼叫 `alternatives()`。

### 0.3 既有實作的問題（移植時一併修正）

| # | 問題 | 例子 | 修法 |
|---|---|---|---|
| B1 | 小調的 V（和聲小調大三）會落進 S-A5 的通用分支 | `key: Am` 的 E 被建議 **Emaj7**（D♯ 是調外音，而且失去屬功能） | 加「調式專屬規則」層（§2.1.3）：小調 V 給 7、7sus4、sus4、7♭9、V/♯5 |
| B2 | 調外大三（II、III、VI、VII＝副屬和弦）也給 maj7 | C 調的 E 被建議 Emaj7（含 D♯）；D 被建議 Dmaj7（含 C♯） | 偵測副屬和弦（§2.2.2）：給 7、7sus4、第一轉位；下一個和弦是目標時信心加分 |
| B3 | 延伸音沒有做調內檢查 | 通用規則若對 iii 給 m9 或 madd9，就會帶進 F♯（C 調） | 每個候選都跑 `diatonic_check`（§2.1.1）；`chromatic:true` 的規則才放行 |
| B4 | 沒看旋律 | C 調的 iii（Em）替代 I 時，旋律在強拍唱 1（C）會變成 ♭6 衝突 | 每個建議都算 `melody_fit`（§2.9.3），太低就隱藏 |
| B5 | `PASS` 不看時值 | 要到套用時才發現「太短」 | 建議階段就算可用時值（≥72 tick 才列出），UI 直接標「放不下」 |
| B6 | 整段換進行只循環對應出現次數，不看和聲節奏 | 一小節兩個和弦和一小節一個和弦被同樣對待 | 加 `--fit bars` 模式（§2.5.4），預設維持既有 `positions` |
| B7 | 命名不一致 | `p1611` 的 spec 其實是 1 6m 2m 5；`p1454` 這裡叫「敬拜常用」，網站叫「搖滾經典」 | 統一用 `data/progressions.json`，名稱以網站為準（§2.5.1） |
| B8 | `why` 和規則都寫死在程式裡 | — | 全部搬到 JSON（§3） |
| B9 | 不認識 aug、5、dim7 的進一步替代；dim 只有 m7b5 | Caug 沒有建議 | 補規則（§2.1.2、§2.3） |

### 0.4 網站裡和和弦相關、要沿用的內容

各段標題照網站原文引用。

| 網站位置（原文） | 內容 | 這份功能表怎麼用 |
|---|---|---|
| 「VI・和弦進行」→「大調進行」「小調進行」「級數是什麼？（一張表）」；常數 `PROGRESSIONS`（16 個）、`PROGRESSIONS_MINOR`（6 個）、`DEGREE_INFO` | 級數模板、功能說明「主（I、iii、vi）＝在家；下屬（IV、ii）＝出門；屬（V、vii°）＝想回家」 | 進行模板（§2.5.1）、功能標籤用語（§2.10） |
| 級數寫法 `parseNumeral`：`/^([ivIV]+°?)(maj7\|sus4\|sus2\|add9\|7)?(?:\/(\d))?$/`，例如 `V/7`、`iii/5`、`I/3`、`ii7`、`II7sus4` | 大寫＝大、小寫＝小、`°`＝減；`/數字`＝低音是第幾級 | 資料檔的級數 token 文法（§3.0） |
| 小調 `NUM_MINOR=['i','ii°','III','iv','v','VI','VII']`；`degreeChordName` 對小調 `V` 借和聲小調大三（「Am 調的 E」） | 小調用**主音**數級數 | 顯示時同時支援「主音級數」和「關係大調簡譜級數」（§2.10.2） |
| 拼字 `spellInKey`：調外音裡，大調的 ♭III、♭VI、♭VII 用降記號，#i°、#iv° 用升記號，小調的升 7 用升記號；`FLAT_KEYS` F Bb Eb Ab Db；斜線低音跟著根音的升降習慣（E/G#、D/F#、C/Bb、Ab/Eb） | 拼字規則 | 新增和弦的拼字要照這套（§2.2.6） |
| 「II・入門和弦」→「為什麼先學這幾個？」；`familyChords`：6＋2＝I ii iii IV V vi＋**V7**＋**III7**（「用來接 vi」） | 6＋2 個和弦 | 「我會的和弦」預設組（§2.8.3）；III7＝V/vi 是網站已經教的副屬和弦 |
| 「III・簡易和弦」→「簡易和弦是什麼？」：「一定要留**根音**和**三音**（七和弦還要七音），最低音最好是根音」；`EASY_CURATED`（簡易 F、Bm…）、`autoSimplify`（只彈 1～4 弦、1～3 弦）；`verdictOf` 的 ✓／△／✗ | 簡易和弦規則 | 吉他簡化、指法難度（§2.6、§2.8） |
| 「IV・換和弦」→「換和弦分析器」「常練的組合」「換和弦為什麼會卡？」；`analyzeChange`：每根手指標成 不動 stay／滑過去 slide／新放下 new／移動 move／放開 lift，加上整個手型平移 shift；難度分「簡單／中等／比較難／簡單（手型不變）」；`goodPairs` 分數＝stay×2＋slide＋(shift?3:0) | 換和弦成本 | 吉他轉換成本（§2.6.2） |
| 「V・和弦總表」→「斜線和弦是什麼？（X/Y＝X on Y）」：**轉位型**（C/E、G/B）、**外加低音型**（Dm7/G、F/G、G/A），其中 **IV/V 型**「聽起來像 V7sus4，常放在回主和弦之前」；`SLASH_CHORDS` 26 個；`generateSlash` 的檢查：「Y 一定是最低的音、X 的根音和三音還在、四個格子以內按得到、手指排得開」 | 斜線和弦分類和產生條件 | 低音線和斜線和弦（§2.4） |
| `FLAVOR`「換個味道」：major→add9「亮、開闊，敬拜最愛」、sus2「空靈、像在等」、sus4「懸著，下一拍回主和弦」、maj7「柔、夢幻」、6「溫暖復古」；minor→m7「比 m 柔和」、madd9「憂傷但明亮」、m9「更深的憂傷」；7→7sus4、9、13；m7→m9、m11「敬拜常用（Em11、Am11）」；maj7→maj9、add9。**只列開放把位有的**（`isOpenVoicing`：有空弦且都在 4 格內），最多 4 個 | 依和弦品質的美化，附可彈性過濾 | 美化規則依品質的備援（§2.1.4），why 的語氣以這裡為準 |
| `substituteFor`：大三沒有開放按法時，改用開放的 maj7、add9 或 sus2；小三改用 m7 | 「更好按的近親」 | 吉他可彈性替代（§2.6.4） |
| 「VII・移調與 Capo」→「我想彈 X 調，要夾幾格？」：手型家族 C G D A E；`capoOptions` 分數＝(橫按數×3)＋capo−(capo==0?3:0)；capo ≤7（「capo 超過第 7 格聲音太細」）；小調先換成關係大調再查 | capo 演算法 | capo 建議（§2.6.3） |
| 「VIII・移調小幫手」：`keySuggestions` 試 12 個移調，依「沒收錄數→橫按數→移動距離」排序，取前 3；勾選「簡易」會改用簡易按法；「換個味道」；`bassWalkTips`（4 條：1→5/7→6、1→1/3→4、6→6/5→4、**4→5/7→1「更想回家」**） | 好彈度 | 移調建議、過渡和弦（§2.3 新增 IV→V/7→I） |
| 「X・敬拜分散與前奏」→「G 家族：無名指、小指不動」（G、Cadd9、Em7、Dsus4、D、G/B、A7sus4、Am7）；「sus 走法（D4、D2 那種）」（`SUS_MOVES` 5 組）；「好聽的分散進行」（`WORSHIP_PROGS` 10 組）；「前奏、間奏、轉調怎麼做」（前奏最後停 V 或 Vsus4；轉調時先彈新調的 V7sus4 → V7；結尾在 I 前放 IV/V，或 Isus4 → I） | 敬拜風格規則 | 風格 `worship` 的規則和模板（§2.5、§2.1） |
| 「進階和弦（吉他＋鋼琴）」→「和弦名稱怎麼看」（`NAME_TABLE`）、「和弦種類總覽」（`ADV_TYPES` 33 種，每種有 iv、must、feel、use）、「鋼琴 vs 吉他：為什麼吉他的和弦會『少音』？」（「先拿掉**五音**，再拿掉**九音或十一音**；**三音、七音和名字上那個延伸音**一定要留」）、「這些和弦常怎麼用」（`ADV_PROGS`：ii–V–I、小調 ii–V–i、經過減七、Line cliché、增和弦往上爬、放克、抒情 add9/maj9） | 和弦字典和省略規則 | `data/chord_qualities.json`（§3.4）、鋼琴與吉他的省略順序（§2.7）、爵士類規則 |
| 資料集 `CHORD_ROWS`（792 列，「780 個和弦＋9sus4；每條按法都逐條弦驗算過音高」），格式 `根音\|種類\|低音\|層\|按法…`；按法 token 寫成「6 格＋6 指＋手型（o 開放／b 橫按／e 簡易／s 斜線）＋來源（c 教科書／t 可移動手型／s 搜尋／l 舊版）」，例如 `x32010x32010oc`；`DS_MUST`（每種品質必留的音）；`DS_SUFFIX`（別名表） | 吉他指法資料 | 指法 DB 的來源候選（§7 開放問題 Q1） |

---

## 1. 功能表

**欄位說明：**
- 輸入、輸出寫的是 Python API 的概念型別。`Song` 是 parser 的結果；`Key` 來自 `parseKey`；`Occ` 是一個和弦出現處，帶 `src{ln,a,b}`、`tick`、`beats`、`section`。
- 優先：P0＝第一版必做（多半是把既有功能搬過來並修正）；P1＝第二版；P2＝之後再做。
- 「既有」＝`subst.js` 已有。「既有＋」＝已有但要擴充或修正。「網站」＝使用者的吉他網站已有，這裡移植概念或資料。

| ID | 功能 | 類別 | 輸入 | 輸出 | 規則／演算法要點 | 資料來源 | 優先 | 既有/新增 |
|---|---|---|---|---|---|---|---|---|
| F-a1 | 單一和弦美化（依級數，大調） | a | 和弦、Key | `[Suggestion]` | 先算級數與品質家族，再查 `beautify.major[deg][family]`，跑調內檢查（§2.1.1），最後算旋律分數 | subst_rules.json `beautify` | P0 | 既有＋（S-A2～A9） |
| F-a2 | 單一和弦美化（小調專屬） | a | 同上（`key.mode=minor`） | 同上 | 用**主音級數**查 `beautify.minor`，例如 V→7／7♭9／7sus4、i→m7／m9／m(maj7) 線條。修 B1 | 同上 | P0 | 新增 |
| F-a3 | 美化：依品質的備援 | a | 和弦 | 同上 | 級數查不到時（調外和弦或沒對應），改用網站 `FLAVOR` 依品質給，一樣要過調內檢查 | `beautify.by_quality` | P0 | 網站 |
| F-a4 | 屬七、sus、dim、aug 美化 | a | 和弦 | 同上 | S-A10～A12，再補 aug→6／7（線條）、dim→dim7（經過）、7→7♭9（解決到小和弦前） | `beautify.by_quality` | P0 | 既有＋ |
| F-a5 | 斜線和弦的美化 | a | 斜線和弦 | 同上 | S-A1（去低音、maj7/低音），再補「外加低音型 → 轉位型」互換，例如 F/G ↔ G7sus4 | `beautify.slash` | P1 | 既有＋ |
| F-a6 | 調內檢查 | a | 候選和弦、Key | bool＋調外音清單 | 和弦音 pc 都在調式音階內才算過；`chromatic:true` 的規則跳過檢查 | chord_qualities.json | P0 | 新增 |
| F-b1 | 同功能替代：主 I↔iii↔vi | b | Occ、Key | Suggestion | 共同音 ≥2；限制：曲子第一個和最後一個和弦不換 I；I→iii 要旋律不在 1 | `functional` | P0 | 既有＋（S-A6、S-A8 只做了一半） |
| F-b2 | 同功能替代：下屬 IV↔ii(7)↔(vi) | b | 同上 | 同上 | IV→ii7（ii7＝IV6 同音）、ii→IV、vi→IVmaj7 | 同上 | P0 | 既有（S-A3、S-A6、S-A7） |
| F-b3 | 同功能替代：屬 V↔vii°、V↔IV/V | b | 同上 | 同上 | vii°→V7（流行化）、V→IV/V（網站「IV/V 型」）、V→V7sus4 | 同上 | P1 | 新增 |
| F-b4 | 副屬和弦 V/x | b | 相鄰兩個 Occ | Suggestion（替換前一個，或插入） | 目標 x∈{ii,iii,IV,V,vi}，副屬根音＝x＋7 半音。「五度圈前導」：前一個和弦根音剛好在 x 上方五度（相差 +7）時，只要把品質改成 7 | `functional.secondary` | P1 | 網站（III7）＋新增 |
| F-b5 | 三全音代理 tritone sub | b | 屬七 Occ＋下一個 | Suggestion | V7(r)→♭II7(r+6)，解決時根音往下半音；旋律檢查共同音（3↔7 互換）；風格限 jazz／R&B | `functional.tritone` | P2 | 新增 |
| F-b6 | 後門終止 backdoor ♭VII7 | b | IV 或 ii 到 I | Suggestion | ii7→♭VII7→I，或 IV→iv→I；♭VII7＝根音 +10 | `functional.borrowed` | P2 | 新增 |
| F-b7 | 借用和弦 iv、♭VI、♭VII、♭III、iiø7 | b | Occ、Key（大調） | Suggestion | IV→iv（S-A3 已有）；vi→♭VI；V→♭VII；ii→iiø7；♭VI→♭VII→I 終止 | `functional.borrowed` | P1 | 既有＋ |
| F-b8 | 拿坡里 ♭II6 | b | iv 或 ii 到 V | Suggestion | 換成 ♭II/4（根音 +1，低音＝4 級，+5 半音）；以小調為主 | `functional.neapolitan` | P2 | 新增 |
| F-b9 | 皮卡第三度、小調 v→V | b | 小調 Occ | Suggestion | 結尾 i→I；v→V（和聲小調） | `functional.minor` | P1 | 新增 |
| F-c1 | 過渡和弦：既有 9 條 | c | 相鄰兩個 Occ | PassingGroup | S-P1～P9 | `passing` | P0 | 既有 |
| F-c2 | 過渡和弦：網站 4→5/7→1 等新條 | c | 同上 | 同上 | 見 §2.3 表的 N 編號 | `passing` | P0 | 網站＋新增 |
| F-c3 | 經過減七 | c | 根音相差全音、往上的兩個和弦 | 同上 | 插入 ♯(from)°7，例如 I→♯i°7→ii、ii→♯ii°7→iii、IV→♯iv°7→V、V→♯v°7→vi | `passing` | P1 | 既有＋（S-P8 只有一條） |
| F-c4 | 副屬第一轉位當經過 | c | 同上 | 同上 | 低音走半音：V/x 的三音＝目標根音 −1 半音，例如 C→A/C♯→Dm、G→E/G♯→Am、F→D/F♯→G | `passing` | P1 | 新增 |
| F-c5 | 半音靠近 chromatic approach | c | 任一目標和弦 | 同上 | 前一拍插入目標 +1 半音（同品質，或屬七） | `passing` | P2 | 新增 |
| F-c6 | 同根 sus 走法 | c | 單一長和弦（≥2 小節或 ≥8 拍） | 同上 | 網站 `SUS_MOVES`：X→Xsus4→X→Xsus2；建議在第 2 小節換 sus | `passing.same_root` | P1 | 網站 |
| F-c7 | Line cliché（同根、內聲部半音線） | c | 單一長和弦 | 同上 | 小調 i→i(maj7)→i7→i6；大調 I→I+→I6→I7（→IV） | `passing.same_root` | P2 | 網站（ADV_PROGS） |
| F-c8 | 可插入時值的預先判斷 | c | Occ 時值 | bool | 前一個和弦剩下 ≥72 tick 才列；和弦歌詞行沒有時值，至少要有 2 個字 | voicing_prefs.json `timing` | P0 | 既有＋（B5） |
| F-d1 | 一般化低音步進（插入斜線和弦） | d | 相鄰兩個和弦 | PassingGroup | 低音相差三度：插一個；相差四度：插兩個。候選順序是 A/m、B/m、含 m 的調內和弦第一轉位、A/m 外加低音型（§2.4.1） | `bass_walk` | P1 | 新增（一般化 S-P1～P9） |
| F-d2 | 轉位選擇最佳化 | d | 一段和弦序列 | 每個和弦的低音 | Viterbi：轉位懲罰＋低音移動成本＋6/4 和第三轉位的限制（§2.4.2） | `bass_walk.costs` | P1 | 新增 |
| F-d3 | 斜線和弦分類和說明 | d | 斜線和弦 | 類型＋why | 轉位型（低音是和弦音）、外加低音型、IV/V 型（低音比根音高全音）。網站 `slashKindText` 的句子照用 | `slash_types` | P0 | 網站 |
| F-d4 | 持續低音 pedal | d | 一段（≥2 個和弦） | Suggestion | 主音持續 I–IV/1–V/1–I；屬音持續 ii7/5、IV/5、I/5→V（副歌前） | `bass_walk.pedal` | P2 | 新增 |
| F-d5 | 斜線和弦可彈性檢查 | d | 斜線和弦 | 指法或 null | 網站 `generateSlash` 的條件；找不到指法就降信心 | chords.json＋voicing_prefs | P1 | 網站 |
| F-e1 | 進行模板庫（合併版） | e | — | 模板清單 | 合併 subst.js 10、網站大調 16、小調 6、敬拜 10、進階 7，去重（§2.5.1） | progressions.json | P0 | 既有＋網站 |
| F-e2 | 整段換進行 | e | 段落、模板 | Plan | 既有的 `positions` 循環對應，加上新的 `bars` 對應（§2.5.4） | progressions.json | P0 | 既有＋ |
| F-e3 | 段落模板比對（這段像哪個進行） | e | 段落和弦序列 | 前 k 個模板＋相似度 | 循環旋轉＋功能感知編輯距離（§2.5.3） | progressions.json | P1 | 新增 |
| F-e4 | 片段改寫規則（ii–V 化、五度圈前導、終止強化） | e | 段落 | `[Suggestion]` | 樣式比對 → 改寫（§2.5.5） | `reharm_patterns` | P1 | 新增 |
| F-e5 | 終止式偵測 | e、j | 段落＋樂句邊界 | `[Cadence]` | 正格、變格（阿們）、半終止、假終止、借用變格、♭VI–♭VII–I（§2.5.6） | `cadences` | P1 | 新增 |
| F-e6 | Turnaround 建議 | e | 段落尾 1～2 小節（下一段是反覆或回到 I） | Suggestion | I–vi–ii–V、I–VI7–ii7–V7、IV/V、V7sus4→V7（§2.5.7） | `reharm_patterns.turnaround` | P1 | 新增 |
| F-e7 | 轉調銜接 | e | 兩段不同 key | Suggestion | 網站規則：插入新調的 V7sus4→V7 一小節 | `reharm_patterns.modulation` | P2 | 網站 |
| F-e8 | 前奏產生 | e | 歌 | 新段落文字 | 網站規則：取副歌最後 4 小節（或主歌前 4 小節），最後停在 V 或 Vsus4 | `reharm_patterns.intro` | P2 | 網站 |
| F-f1 | 單一和弦的指法難度分數 | f | 和弦（＋capo） | 分數、等級 L1～L4 | §2.6.1 的成本式，橫按、跨格、悶弦都有權重 | voicing_prefs.json `guitar` | P0 | 新增（chords.js 只有 open 優先） |
| F-f2 | 換和弦成本 | f | 兩個指法 | 分數＋說明 | 網站 `analyzeChange`：stay、slide、new、move、lift、shift（§2.6.2） | voicing_prefs.json | P1 | 網站 |
| F-f3 | 全曲指法選擇（Viterbi） | f | 和弦序列、候選指法 | 每處的指法 | 最小化 Σ指法成本＋Σ轉換成本；尊重 `chord:` header 和使用者偏好按法 | chords.json、voicing_prefs | P1 | 新增 |
| F-f4 | Capo 建議（不改實際音高） | f | 歌 | 前 k 個 (capo, 手型調, 分數) | 對 capo 0～7 計算 Σ（手型和弦的最佳指法成本）＋capo 懲罰（§2.6.3） | voicing_prefs.json `capo` | P0 | 網站（capoOptions 一般化） |
| F-f5 | 移調建議（改實際音高） | f | 歌、旋律音域 | 前 k 個移調 | 網站 `keySuggestions`，再加上旋律音域分數 | voicing_prefs.json | P1 | 網站＋新增 |
| F-f6 | 更好按的近親替代 | f | 橫按和弦 | Suggestion | 網站 `substituteFor`：大三→開放的 maj7、add9 或 sus2；小三→m7（例如 F→Fmaj7） | `playability_subs` | P0 | 網站 |
| F-f7 | 簡易按法 | f、h | 橫按和弦 | 指法 | 網站 `EASY_CURATED`、`autoSimplify`（只彈 1～4 或 1～3 弦），驗證要留根音和三音（七和弦還要七音） | chords.json `easy` | P0 | 網站 |
| F-f8 | G 家族、固定指型偏好 | f | 歌（G 調或 capo 成 G 手型） | 指法組 | 網站「G 家族：無名指、小指不動」，整組換掉 | voicing_prefs.json `families` | P1 | 網站 |
| F-f9 | 烏克麗麗 | f | 和弦 | 指法 | GCEA 定弦，4 弦；同一套成本式，換參數 | voicing_prefs.json `ukulele` | P2 | 新增 |
| F-g1 | 鋼琴右手聲部進行（DP） | g | 和弦序列 | RH、LH 的 MIDI | 用正式成本式（§2.7）加 Viterbi，取代貪婪的 `voiceRH` | voicing_prefs.json `piano` | P1 | 既有＋（piano.js 是貪婪版） |
| F-g2 | 延伸和弦的省略順序 | g、f | 和弦 | 保留音集合 | 網站規則：先省略 5，再省略 9 或 11；3、7 和名字上的延伸音要留；左手彈根音時右手省略根音 | chord_qualities.json `omit_order` | P0 | 網站＋既有（piano.js 先省根音、再省 5） |
| F-h1 | 剝延伸音成三和弦 | h | 和弦 | 簡化和弦 | 對照表 §2.8.1（maj7、add9、6、sus2→大三；m7、m9、m11→m；7、9、13→7→大三…） | `simplify` | P0 | 新增 |
| F-h2 | 斜線和弦簡化 | h | 斜線和弦 | 和弦 | 轉位型去掉低音；IV/V 型→V（或 V7sus4）；外加低音型去掉低音 | `simplify.slash` | P0 | 既有（S-A1 第一項）＋ |
| F-h3 | 限定「我會的和弦」 | h | 歌、已知和弦集合 | Plan＋未解決清單 | 依序試：簡化 → 同功能替代 → 簡易按法 → capo 或移調搜尋（§2.8.3） | `simplify`、known_sets.json | P0 | 新增（網站有 6＋2 的概念） |
| F-h4 | 難度等級預設組 | h | 等級 | 和弦集合 | 網站 C 調、G 調的 6＋2，G 家族，`LEARN_ORDER` | known_sets.json | P1 | 網站 |
| F-i1 | 從和弦偵測調性 | i | 歌 | 前 3 個 Key＋信心 | 24 調打分（§2.9.1），和 `key:` 比對 | `key_detect` | P0 | 新增 |
| F-i2 | OCR 誤讀偵測 | i | 歌 | `[Fix]` | 混淆表產生候選 → 可解析 → 打分差 Δ≥閾值才提出（§2.9.2）；不自動套用 | ocr_confusions.json | P1 | 新增 |
| F-i3 | 和弦對旋律衝突 | i | 歌（需要第 2 層旋律） | `[Clash]` | 依區間分類、時值、拍位加權（§2.9.3）；給修正建議（sus4、add9、換和弦） | clash_rules.json | P0 | 新增 |
| F-i4 | 無法解析的和弦 | i | 歌 | 清單 | `parseChord().unparsed` 或 `normalizeQuality` 退回成 `''`、但原字串不是空的 | — | P0 | 新增 |
| F-j1 | 級數標記 | j | 歌、樣式 | 每處的級數字串 | 既有 `chordToNumeral`（roman、nashville），加 `jianpu`（關係大調數字）和副屬、借用標記 | chord_qualities | P0 | 既有＋（theory.js） |
| F-j2 | 功能標籤 家／出門／想回家 | j | 同上 | T、S、D、chromatic | 網站 `DEGREE_INFO` 的用語 | `functions` | P0 | 網站 |
| F-j3 | 段落和聲摘要 | j | 段落 | Summary | 和聲節奏、循環、模板比對、終止式、功能比例（§2.10.3） | progressions.json | P1 | 新增 |

---

## 2. 各類規則細表

### 2.0 共同定義

- **pc**：音高類別 0～11（C=0）。**o**：和弦根音相對**主音**的半音數，`o = (root_pc − tonic_pc) mod 12`。
- **主音級數 deg_t**（roman 顯示用）：大調 `MAJOR_STEPS=[0,2,4,5,7,9,11]`，小調（自然小調）`MINOR_STEPS=[0,2,3,5,7,8,10]`。o 在表內就得到 1～7；不在表內，就用 ♭（下一級減 1）或 ♯（上一級加 1）表示，和 `chordToNumeral` 的規則相同。
- **關係大調級數 deg_r**（簡譜、既有 subst.js 用）：`(root_pc − relMajor_pc) mod 12` 再查 `MAJOR_STEPS`。大調 deg_r＝deg_t；`key: Am` 時 Am＝6、E＝3。
- **品質家族 family**：沿用 `subst.js family()`，分成 major、minor、dom、dim，另外把 sus、aug、5 獨立出來（§3.4 的 `family` 欄）。
- **規則分兩層：**
  1. **調內和弦集規則**：用 deg_r 寫。大調和關係小調的調內和弦是同一組，所以兩個調式都適用。既有的 S-A、S-P 全部屬於這層。
  2. **調式專屬規則**：用 deg_t 加 `mode` 寫，只在那個調式生效。例如小調 V 大三、Neapolitan、大調借用 iv、♭VI、♭VII。
- **調內檢查 `diatonic_check(chord, key, allow)`**：`allow` 是額外允許的 pc 集合。小調預設允許 ♯7（和聲小調）和 ♯6（旋律小調），對應 o=11 和 o=9。

### 2.1 單一和弦美化（類別 a）

#### 2.1.1 大調：各級可用的延伸（C 調為例）

半音數都相對和弦根音。下表「調內？」欄就是 `diatonic_check` 的結果，演算法要自動算，不必寫死，表列出來是為了核對。

| 級 | 和弦 | 候選（品質：音程） | 調內？ | 建議順序和 why（既有的照抄；新增的用同樣語氣） |
|---|---|---|---|---|
| I | C | add9 `0 4 7 14`、maj7 `0 4 7 11`、sus2 `0 2 7`、6 `0 4 7 9`、6/9 `0 4 7 9 14`、maj9 `0 4 7 11 14`、sus4 `0 5 7` | 全部 ✓ | 既有：add9「更開闊、現代（主和弦最常用的美化）」、maj7「柔和、帶爵士味」、sus2「空靈、懸浮」、I/3、I/5。**新增：** 6「溫暖復古，老歌結尾常用」、6/9「飽滿又柔和，不會像 maj7 那麼漂」（風格 jazz、ballad）、maj9「比 maj7 更夢幻、更寬」（jazz）、**sus4→I**「懸著，下一拍回主和弦；歌的最後一個和弦很適合」（只在段落最後的 I 出現，且 I 至少 2 拍；拆成 Isus4 和 I 各半） |
| ii | Dm | m7 `0 3 7 10`、m9 `+14`、m11 `+17`、madd9、m6 `0 3 7 9`、7sus4（D7sus4）`0 5 7 10` | 全部 ✓（m6 的 B ✓） | 既有：m7、m9、m11「現代敬拜常用的開放聲響」、IV。**新增：** madd9「憂傷但明亮」、**ii7/5（Dm7/G）**「外加低音型：低音先到 5，聽起來像 V11，接 I 很柔」（只在下一個是 V 或 I 時）、m6（jazz） |
| iii | Em | m7 `0 3 7 10` ✓；m9 ✗（F♯）；madd9 ✗；sus4（Esus4，A）✓；m11 嚴格說含 9 ✗，所以改用 **m7add11**（吉他 Em11＝000000 其實是這個） | 部分 | 既有：m7、I/3。**新增：** Esus4→Em「先懸著再回來」（P2）。**不要給** m9 或 madd9 |
| IV | F | maj7 `0 4 7 11`、add9、6、sus2、maj9、maj7♯11 `0 4 7 11 18`（B＝調內，Lydian 色彩）、6/9 | 全部 ✓；sus4 ✗（B♭） | 既有：maj7「IV 最常用的美化，柔而亮」、add9、m（iv，借用）、6「復古、溫暖」、ii7。**新增：** maj9（jazz、ballad）、sus2「空靈、像在等」、maj7♯11「夢幻、懸浮（爵士）」（jazz，P2） |
| V | G | 7、9、13 `0 4 7 10 21`、sus4、7sus4、add9、6、11 | 全部 ✓；maj7 ✗（F♯） | 既有：sus4、7、9、V/7、I/5。**新增：** 7sus4「先懸著再解決（G7sus4 → G7）」（網站 FLAVOR 原文）、13「更厚的屬和弦」（jazz）、**IV/V（F/G）**「外加低音型：聽起來像 V7sus4，常放在回主和弦之前」（網站原文；worship、pop） |
| vi | Am | m7、m9（B ✓）、madd9、m11（D ✓）、sus2、sus4 | ✓；m6 ✗（F♯） | 既有：m7、m9、madd9、IVmaj7、vi/5。**新增：** m11「厚實、流動」（worship；吉他 Am11＝x00010） |
| vii° | Bdim | m7b5 `0 3 6 10`（A ✓）；dim7 ✗（A♭，借自和聲小調） | m7b5 ✓ | 既有：m7b5「半減七，比減三和弦柔和」。**新增：** **V7**「流行歌幾乎都用 V7 代替七級」（網站 DEGREE_INFO 原文；簡化方向，也列進 §2.8） |

#### 2.1.2 屬七、sus、dim、aug（依品質，不分級數）

| 原品質 | 候選 | 條件 | why |
|---|---|---|---|
| 7 | 9、13、7sus4、sus4（V 才給） | 既有 S-A10 | 爵士味／更豐富／先懸念再解決／去掉七音的懸念版 |
| 7 | **7♭9** `0 4 7 10 13` | 下一個和弦是小和弦，且根音＝本和弦 −7（例如 E7→Am） | 「解決到小和弦前，張力更強（帶點西班牙味）」 |
| 7 | **7♯5** `0 4 8 10` | 同上 | 「比屬七更擠、更想解決」（網站 ADV_TYPES 原文） |
| sus4、7sus4 | 大三、7 | 既有 S-A11 | 解決回大三和弦（sus4 → 大）／解決到屬七 |
| dim | m7b5（既有）、**dim7**（經過用，下一個和弦根音＝本和弦 +1） | — | 「減七：非常緊張，一定要解決；當經過和弦最順」 |
| aug | 6（`I+ → I6`）、7 | 前一個和弦同根大三時 | 「五音一格一格往上爬：C → Caug → C6 → C7」（網站 ADV_PROGS「增和弦往上爬」） |
| 5（強力和弦） | 大三、小三（依調內三音） | — | 「補回三音，分出大小調」 |

#### 2.1.3 小調專屬（用 deg_t；以 A 小調為例）

這張表直接修正 B1。

| 級（主音級數） | o | 原和弦 | 候選 | why |
|---|---|---|---|---|
| i | 0 | Am | m7、m9、madd9、m11；長和弦再給 line cliché（§2.3 N12） | 更柔／更濃、現代／憂傷但明亮／厚實、流動 |
| ii° | 2 | Bdim | m7b5 | 「小調的 ii 用半減七，接 V 更順（Bm7♭5 → E7 → Am）」 |
| III | 3 | C | maj7、add9、6 | 同大調 I 的語氣 |
| iv | 5 | Dm | m7、m9、m6（B ✓） | 「Am6 常接在 Am 後面；也是小調 ii–V 裡 ii 的另一種寫法」（網站 ADV_TYPES m6 原文） |
| v | 7 | Em | **V（E）**、**V7（E7）** | 「小調的 V 借大和弦（E、E7），讓它更想回家」（網站「級數是什麼？」原文改寫） |
| V（和聲） | 7 | E | 7、7sus4、sus4、7♭9、7♯5；**不給** maj7 或 add9 的 maj7 類 | 更想回到主和弦（屬七）／先懸念再解決／解決到小和弦前，張力更強 |
| VI | 8 | F | maj7、add9、6、maj7♯11 | 柔、夢幻／亮、開闊 |
| VII | 10 | G | 7（＝V/III）、sus4、add9、6 | 「G7 會想去 C（III），小調裡常這樣繞」 |

#### 2.1.4 備援：依品質（網站 `FLAVOR`，原文）

級數查不到（調外和弦、多重借用）時用這張，一樣要過調內檢查（可設成「調外和弦本身的音不算錯，只檢查新增的音」）。

- major：add9「亮、開闊，敬拜最愛」、sus2「空靈、像在等」、sus4「懸著，下一拍回主和弦」、maj7「柔、夢幻」、6「溫暖復古」
- minor：m7「比 m 柔和」、madd9「憂傷但明亮」、m9「更深的憂傷」
- 7：7sus4「先懸著再解決（G7sus4 → G7）」、9「爵士、藍調味」、13「更厚的屬和弦」
- m7：m9「更深」、m11「敬拜常用（Em11、Am11）」
- maj7：maj9「更夢幻」、add9「回到亮一點」

吉他模式要再加網站的過濾：**只留開放把位有的**（有空弦且都在 4 格內），最多 4 個。

### 2.2 功能替代（類別 b）

#### 2.2.1 功能群組（網站用語）

| 功能 | 大調級數 | 小調級數 | 網站說法 |
|---|---|---|---|
| T 主 | I、iii、vi | i、III、(VI) | 在家 |
| S 下屬 | IV、ii、(vi) | iv、ii°、VI | 出門 |
| D 屬 | V、vii° | V（借）、v、VII、vii°7（借） | 想回家 |

| 規則 ID | from → to | 共同音 | 限制 | why |
|---|---|---|---|---|
| FN-1 | I → vi | 2（1、3） | 不換曲子第一和最後的 I；旋律在強拍是 5 時降分 | 「同一組音的憂鬱版（vi 是 I 的關係小調）」 |
| FN-2 | I → iii | 2（3、5） | 旋律強拍不能是 1（會變 ♭6 衝突） | 「比 I 憂鬱一點」（網站 DEGREE_INFO） |
| FN-3 | vi → I、vi → IVmaj7 | 2、3 | — | 既有：同功能替代（vi→IVmaj7） |
| FN-4 | iii → I/3 | 2＋同低音 | — | 既有：同功能、低音不變（iii→I/3），更明亮 |
| FN-5 | IV → ii7、IV → ii | 3、2 | — | 既有：同功能替代（IV→ii7），低音往下走 |
| FN-6 | ii → IV | 2 | — | 既有：同功能替代（ii→IV） |
| FN-7 | vii° → V7 | 3（vii° 全在 V7 裡） | — | 「流行歌幾乎都用 V7 代替」 |
| FN-8 | V → IV/V（F/G） | — | 下一個是 I | 「聽起來像 V7sus4，常放在回主和弦之前」 |
| FN-9 | V → V7sus4 → V7 | — | V ≥2 拍 | 「先懸著再解決」 |

#### 2.2.2 副屬和弦 V/x（大調；半音以主音為 0）

規則：副屬根音 r＝(目標根音 o_x＋7) mod 12；品質 7（或大三）；第一轉位的低音＝r＋4＝o_x−1（導音）。

| 目標 x | o_x | V/x 根音 o | C 調 | 第一轉位（低音走半音） | 網站 |
|---|---|---|---|---|---|
| ii | 2 | 9 | A7 | A/C♯（低音 1→♯1→2） | — |
| iii | 4 | 11 | B7 | B/D♯（低音 2→♯2→3） | — |
| IV | 5 | 0 | C7 | C/E（低音 3→4） | — |
| V | 7 | 2 | D7 | D/F♯（低音 4→♯4→5） | D/F♯ 在 `SLASH_CHORDS` |
| vi | 9 | 4 | E7 | E/G♯（低音 5→♯5→6） | **III7**：6＋2 的客串和弦；E/G♯ 在 `SLASH_CHORDS` |

套用方式（依優先序）：
1. **五度圈前導（只改品質）：** 前一個和弦 A 的根音＝o_x＋7，就把 A 改成 7。例如 Em→Am 變成 **E7**→Am；Dm→G 變成 D7→G；Am→Dm 變成 A7→Dm；C→F 變成 C7→F。why：「把 X 改成屬七，更想往 Y 走（V/Y）」。信心 0.75。
2. **插入：** A 剩下 ≥2 拍（96 tick）時，把後半換成 V/x 或其第一轉位。why：「插一個 Y 的屬和弦，像替 Y 開門」。信心 0.6。
3. **ii–V 化（擴充）：** A 剩下 ≥4 拍時，插入 ii/x→V/x，例如 F→Am 之間插 Bm7♭5–E7。限 jazz。信心 0.4。

小調：V/iv＝i7（Am7→Dm 改成 A7）、V/VI＝III7（C7→F）、V/III＝VII7（G7→C）。

#### 2.2.3 三全音代理（P2）

- 條件：屬七 X7（根音 r），下一個和弦根音＝r−7（正常解決）。
- 替代：(r+6)7，例如 G7→D♭7→C、E7→B♭7→Am。
- 共同音：X7 的 3 和 ♭7 等於代理和弦的 ♭7 和 3（G7 的 B、F＝D♭7 的 C♭、F）。
- 旋律：強拍音必須屬於代理和弦的 {0,4,7,10}，或可用張力 {2,6,9}（相對新根音），否則淘汰。
- 風格：jazz、r&b。why：「三全音代理：低音半音往下滑進主和弦，很爵士」。

#### 2.2.4 借用和弦（大調借自同主音小調）

| ID | 借用 | o | 例（C） | 典型位置 | why |
|---|---|---|---|---|---|
| BR-1 | iv | 5m | Fm | IV → iv → I | 既有：借用小調（IV→iv），解決回主和弦時特別動人 |
| BR-2 | ♭VII | 10 | B♭ | V → ♭VII（搖滾），或 ♭VII → I（混合利地安） | 「不走 V 也能回家，比較開闊、搖滾」 |
| BR-3 | ♭VI | 8 | A♭ | vi → ♭VI；♭VI → ♭VII → I | 「借一點小調的暗，副歌高潮前很有戲」 |
| BR-4 | ♭VII7（後門） | 10 | B♭7 | ii7(iv7) → ♭VII7 → I | 「後門終止：從旁邊回家，柔一點」 |
| BR-5 | ♭III | 3 | E♭ | I → ♭III → IV | 「藍調、搖滾色彩」（P2） |
| BR-6 | iiø7 | 2 | Dm7♭5 | iiø7 → V7 → I | 「ii 換半減七，帶一點小調的愁」 |

拼字照網站 `spellInKey`：大調的 ♭III、♭VI、♭VII 用降記號（C 調寫 E♭、A♭、B♭）。

#### 2.2.5 拿坡里、皮卡第、小調 V（P1～P2）

- **NP-1 拿坡里：** 小調 iv（或 iiø）→ V，把 iv 換成 **♭II/4**（根音 o=1，低音 o=5）。例：Am 調 Dm→E7 改成 B♭/D→E7。why：「拿坡里和弦：古典味的悲壯，接 V 很有力」。
- **PC-1 皮卡第：** 小調曲子最後的 i 改成 I（Am→A）。why：「最後一下換成大和弦，像天亮了」。
- **MV-1：** 小調 v（Em）→ V（E）或 V7（E7），只在下一個是 i 時。

#### 2.2.6 新和弦的拼字

所有新產生的和弦名都要走 `spell_in_key(pc, key)`，規則同網站 `spellInKey`：
- 調內音照音級選字母。
- 調外音：大調的 o∈{3,8,10} 用 ♭；o∈{1,6} 用 ♯（#i°、#iv°）；小調除了 o=1 以外的調外音用 ♯（升 7 寫 G♯）。
- 斜線低音跟著同一個調的拼字。

既有的 `nameOf(pc,key)` 只看 `key.useFlats`，在 C 調會把 A♭ 寫成 G♯，要換掉。

### 2.3 過渡／經過和弦（類別 c）

用關係大調級數比對 from→to（大小調共用），帶 `mode` 的只在那個調式生效。「既有」那幾條的 why 照抄 subst.js。

| ID | from → to | 插入（級數 token） | C 調例 | 需要時值 | 風格 | why | 來源 |
|---|---|---|---|---|---|---|---|
| S-P1 | I → vi | V/7 | C–G/B–Am | ≥1.5 拍 | 全部 | I → V/7 → vi：低音 1→7→6 一階一階往下 | 既有 |
| S-P2 | I → vi | I/7 | C–C/B–Am | ≥1.5 拍 | pop、worship | I → I/7 → vi：低音 1→7→6（主和弦的轉位版） | 既有 |
| S-P3 | I → IV | I/3 | C–C/E–F | ≥1.5 拍 | 全部 | I → I/3 → IV：低音 1→3→4 | 既有 |
| S-P4 | V → I | V/7 | G–G/B–C | ≥1.5 拍 | 全部 | V → V/7 → I：低音 5→7→1 | 既有 |
| S-P5 | IV → ii | I/3 | F–C/E–Dm | ≥1.5 拍 | 全部 | IV → I/3 → ii：低音 4→3→2 | 既有 |
| S-P6 | vi → IV | vi/5 | Am–Am/G–F | ≥1.5 拍 | 全部 | vi → vi/5 → IV：低音 6→5→4 | 既有 |
| S-P7 | iii → I | iii/2 | Em–Em/D–C | ≥1.5 拍 | pop | iii → iii/2 → I：低音 3→2→1 | 既有 |
| S-P8 | IV → V | ♯iv°（♯4dim） | F–F♯dim–G | ≥1.5 拍 | 全部 | IV → ♯IV° → V：低音半音爬上去 | 既有 |
| S-P9 | vi → V | vi/5 | Am–Am/G–G | ≥1.5 拍 | 全部 | vi → vi/5 → V：低音先到 5 再換和弦 | 既有 |
| N1 | IV → I | V/7 | F–G/B–C | ≥1.5 拍 | 全部 | IV → V/7 → I：4 → 5/7 → 1，更想回家 | 網站 `bassWalkTips` |
| N2 | I → ii | ♯i°7 | C–C♯dim7–Dm | ≥1 拍 | pop、jazz、worship | I → ♯I°7 → ii：低音半音往上走（經過減七） | 網站 ADV_PROGS |
| N3 | I → ii | VI/♯1（V/ii 第一轉位） | C–A/C♯–Dm | ≥1 拍 | pop、worship | I → VI/♯1 → ii：A 是 Dm 的屬和弦，低音 1→♯1→2 | 新增 |
| N4 | ii → iii | ♯ii°7 | Dm–D♯dim7–Em | ≥1 拍 | jazz、pop | ii → ♯II°7 → iii：低音半音往上 | 新增 |
| N5 | V → vi | III/♯5（V/vi 第一轉位） | G–E/G♯–Am | ≥1 拍 | 全部 | V → III/♯5 → vi：低音 5→♯5→6 半音爬上去 | 新增（E/G♯ 在網站 SLASH_CHORDS） |
| N6 | V → vi | ♯v°7 | G–G♯dim7–Am | ≥1 拍 | jazz | V → ♯V°7 → vi：低音半音往上 | 新增 |
| N7 | IV → V | II/♯4（V/V 第一轉位） | F–D/F♯–G | ≥1 拍 | 全部 | IV → II/♯4 → V：D 是 G 的屬和弦，低音 4→♯4→5 | 新增 |
| N8 | IV → vi | V | F–G–Am | ≥2 拍 | pop、worship | IV → V → vi：低音 4→5→6 一路往上（王道進行的走法） | 新增 |
| N9 | I → IV | I/♭7 → IV/6（插兩個） | G–G/F–C/E | ≥3 拍 | pop、worship | I → I/♭7 → IV/6：低音 1→♭7→6 往下（外加低音型，很常見的敬拜走法） | 新增（G/F 在網站 SLASH_CHORDS） |
| N10 | I → IV | I7 | C–C7–F | ≥1 拍 | pop、gospel、blues | I → I7 → IV：把 I 變成 IV 的屬和弦，更想往前走 | 新增（＝V/IV） |
| N11 | X → X（同一和弦 ≥2 小節） | Xsus4 → X → Xsus2 | D–Dsus4–D–Dsus2 | ≥8 拍 | worship | sus 走法：一個和弦上動一兩根手指，就有流動感 | 網站 `SUS_MOVES` |
| N12 | i → i（小調長和弦，`mode:minor`） | i(maj7) → i7 → i6 | Am–AmM7–Am7–Am6 | ≥8 拍 | ballad、jazz | Line cliché：Am 不動，最高音一格一格下來 | 網站 ADV_PROGS |
| N13 | I → IV（I ≥4 拍） | I+ → I6 → I7 | C–Caug–C6–C7–F | ≥4 拍 | jazz、ballad | 五音一格一格往上爬 | 網站 ADV_PROGS |
| N14 | I → I（段落最後） | Isus4 → I | Csus4–C | ≥2 拍 | worship、pop | 結尾停在 Isus4 → I | 網站「前奏、間奏、轉調怎麼做」 |
| N15 | V → I（段落最後） | IV/V | F/G–C | ≥2 拍 | worship | 最後一個 I 和弦前面放 IV/V | 同上 |
| N16 | 任意 → X（P2） | X 上方半音（同品質或屬七） | D♭–C、D♭7–C | ≥0.5 拍 | jazz、gospel | 從上面半音滑進來 | 新增 |
| N17 | vi → ii | VI7 | Am–A7–Dm | ≥1 拍 | pop、jazz | vi → VI7 → ii：Am 變成 A7，更想去 Dm | 新增（＝V/ii） |

**時值規則：**
- 「≥1.5 拍」沿用 `applyPassing` 的 72 tick 門檻。插入點在 from 時值的一半，對齊音符邊界。
- 插兩個（N9）時，from 剩下的時值切成三等份，每份 ≥1 拍。
- 和弦歌詞行沒有時值：「≥1.5 拍」的規則改成要求該段至少 2 個字；插兩個要求至少 3 個字。
- 只有和弦的小節（`| [D] / / / / |`）用斜線數當拍數。

### 2.4 轉位與低音線（類別 d）

#### 2.4.1 一般化低音步進

既有的 S-P 和網站 `bassWalkTips` 都是這個演算法的特例。

```
input: A(低音 a), B(低音 b), key, avail_ticks
d = 調內級距(a → b)            # 以關係大調音階的級數算，帶方向
if |d| == 1 且 a、b 相差全音:    # 半音經過
    m = a 和 b 之間那個半音
    candidates = [ dim7 根音在 m、
                   V/B 第一轉位（三音 = m，B 是大或小三和弦時）]
elif |d| == 2:                   # 相差三度：插一個
    m = 中間那一級的 pc
    candidates = 依序：
      1. A/m   （m ∈ tones(A)：A 的轉位，「延續」）              conf 0.8
      2. B/m   （m ∈ tones(B)：B 提前轉位）                        conf 0.7
      3. C/m   （C 是調內和弦、C≠A、C≠B、m 是 C 的三音或五音；
                 三音優先，例如 I→vi 時 m=7 → V/7）                conf 0.75
      4. A/m   （m ∉ tones(A)：外加低音型，例如 C/B）              conf 0.55，風格限 pop、worship
elif |d| == 3:                   # 相差四度：插兩個（例如 1→7→6→5）
    m1、m2 依序走同一套流程，相鄰兩個插入的和弦不可相同
過濾：不能重複 A 或 B；吉他模式要有可彈指法（§2.4.4）；時值要夠（§2.3）
```

why 的模板（自動產生時用）：`"{A} → {X} → {B}：低音 {a級}→{m級}→{b級} 一階一階{往下/往上}"`，和 S-P1 的語氣一致。

#### 2.4.2 轉位選擇最佳化（Viterbi）

狀態是每個和弦可選的低音 ∈ {根音、三音、五音、七音（有七音時）}。

| 成本項 | 值（預設，放 `voicing_prefs.json bass`） |
|---|---|
| 原位 | 0 |
| 第一轉位（三音在低音） | 1.0 |
| 第二轉位（五音在低音） | 2.5；但符合「經過 6/4」（前後低音同音或級進）或「終止 6/4」（I/5 → V）時改成 0.8 |
| 第三轉位（七音在低音） | 1.5；下一個低音沒有往下級進（−1 或 −2 半音）時 +3 |
| 低音移動 0 半音（同音） | 0.6 |
| 1～2 半音（級進） | 0 |
| 3～4 半音（三度） | 1.0 |
| 5 或 7 半音（四、五度，原位根音進行很自然） | 0.5（兩個都是原位時），否則 1.5 |
| 6 半音（三全音） | 3 |
| ≥8 半音 | 2 |
| 曲子第一個、最後一個和弦、終止式的 V→I | 必須原位（違反時 +10） |
| 吉他模式：這個斜線和弦沒有可彈指法 | +5 |

輸出就是每個和弦的 `/低音`。只有成本下降 ≥1.5 的位置才列成建議（避免一次改太多）。

#### 2.4.3 斜線和弦類型（網站 `slashKindText` 原文）

令 iv＝(低音 − 根音) mod 12：

| 類型 | 判斷 | why（原文） |
|---|---|---|
| 轉位型 | iv ∈ 該品質的和弦音 | 低音 {Y} 是這個和弦本來就有的{三音／五音／七音}，和弦沒變，只是換了最低音，讓低音走得順。 |
| 外加低音型（IV/V 型） | iv = 2 | 低音 {Y} 比根音高一個全音，聽起來像 {Y}7sus4／{Y}11：柔柔的張力，常放在回主和弦之前（G/A → D、F/G → C）。 |
| 外加低音型 | 其他 | 低音 {Y} 不在這個和弦裡，會變成新的顏色，常用在段落結尾、準備回到主和弦。 |

#### 2.4.4 斜線和弦可彈性（網站 `generateSlash` 條件）

依序找：網站精選 `SLASH_CHORDS`（26 個）→ 資料集（s 層）→ 自動產生。

自動產生的做法：拿 X 的按法，把比低音粗的弦悶掉，在第 6、5 或 4 弦找到 Y 當最低音。必須同時符合：
- Y 是最低音；
- X 的根音和三音還在（sus 和弦不檢查三音）；
- 按的格子跨度 ≤4；
- 手指排得開。

都找不到就退回「先彈 X，最低音換成 Y」（網站 fallback 的說法）。

#### 2.4.5 持續低音（P2）

| ID | 樣式 | 例（C） | 使用時機 | why |
|---|---|---|---|---|
| PD-1 | 主音持續 | C – F/C – G/C – C | 前奏、結尾、pad | 「低音一直踩在 1，上面換和弦，很穩、很有敬拜感」 |
| PD-2 | 屬音持續 | Dm7/G – F/G – C/G – G | 副歌前 1～2 小節 | 「低音停在 5 蓄力，進副歌時特別有力」 |

### 2.5 整段進行替換與重配（類別 e）

#### 2.5.1 合併後的模板庫

`seq` 用網站的 roman 寫法，`/數字`＝低音級數。資料裡也存既有的 Nashville `spec`。

| id | 名稱（以網站為準） | seq | 調式 | 標籤 | 來源 |
|---|---|---|---|---|---|
| p1564 | 1564（萬用四和弦） | I V vi IV | major | 必學；pop、worship | subst＋網站 |
| p1645 | 1645（50 年代／抒情） | I vi IV V | major | 必學；pop、ballad | subst＋網站 |
| p6415 | 6415（小調感起手） | vi IV I V | major | 必學；pop、worship | subst＋網站 |
| p145 | 145（三和弦打天下） | I IV V | major | 必學；folk | 網站 |
| p4536 | 4536（王道進行） | IV V iii vi | major | 必學；pop、ballad | subst＋網站 |
| canon | 卡農進行 | I V vi iii IV I IV V | major | 必學；ballad、worship | 網站 |
| canon_bass | 卡農（低音下行版） | I V/7 vi iii/5 IV I/3 IV V | major | ballad、worship | 網站 |
| canon_25 | 卡農（結尾換 2–5） | I V/7 vi iii IV I/3 ii7 V | major | worship | 網站（「白板上『忠心到永遠』那種」） |
| p1465 | 1465 | I IV vi V | major | pop | 網站 |
| p4156 | 4156 | IV I V vi | major | pop | 網站 |
| p1415 | 1415（兒歌／民謠） | I IV I V | major | folk | 網站 |
| p1454 | 1454（搖滾經典） | I IV V IV | major | rock、worship | subst（舊名「敬拜常用」）＋網站 |
| p1625 | 1625（循環進行） | I vi ii V | major | jazz、pop | 網站（＝subst 的 `p1611`，修 B7） |
| ii_v_i | ii–V–I（爵士終止式） | ii7 V7 Imaj7 | major | jazz | 網站 |
| p15_7_64 | 1 – 5/7 – 6 – 4（走低音） | I V/7 vi IV | major | 必學；worship | 網站（PROGRESSIONS＋WORSHIP_PROGS★） |
| blues12 | 12 小節藍調 | I I I I IV IV I I V IV I V | major | blues | 網站 |
| p1573 | 1 – 5/7 – 6m – 5（低音下行） | I V/7 vi V | major | pop | subst |
| p2514 | 2m7 – 5 – 1maj7 – 4maj7（爵士味） | ii7 V Imaj7 IVmaj7 | major | jazz | subst |
| p1364 | 1 – 3m – 4 – 5（明亮） | I iii IV V | major | pop | subst |
| p6543 | 6m – 5 – 4 – 3m（下行） | vi V IV iii | major | pop | subst |
| w_canon | 卡農敬拜版（白板那首） | I V/7 vi iii IV I/3 ii7 V | major | worship★ | 網站 WORSHIP_PROGS（與 canon_25 同序列，合併為別名） |
| w6415 | 6 – 4 – 1 – 5（現代敬拜起手） | vi IV I V | major | worship★ | 網站（＝p6415，合併） |
| w1465 | 1 – 4 – 6 – 5 | I IV vi V | major | worship | 網站（＝p1465，合併） |
| w6545 | 6 – 5 – 4 – 5（盤旋） | vi V IV V | major | worship | 網站（「一直不解決，適合禱告、等候的段落」） |
| m_6415 | i–VI–III–VII（小調 6415） | i VI III VII | minor | 必學；pop | 網站 |
| m_i_vii_vi_vii | i–VII–VI–VII | i VII VI VII | minor | 必學；pop | 網站 |
| m_andalusian | i–VII–VI–V（安達魯西亞） | i VII VI V | minor | pop、flamenco | 網站 |
| m_circle | i–iv–VII–III（小調循環） | i iv VII III | minor | folk、ballad | 網站 |
| m_iivi | i–iv–v–i | i iv v i | minor | folk | 網站 |
| m_i_vi_vii | i–VI–VII | i VI VII | minor | pop、rock | 網站 |
| m_ii_v_i | 小調 ii–V–i | iiø7 V7♭9 i | minor | jazz | 網站 ADV_PROGS |
| pass_dim | 經過減七 | I ♯i°7 ii7 V7 | major | jazz、pop | 網站 ADV_PROGS |
| cliche_m | Line cliché | i i(maj7) i7 i6 | minor | ballad | 網站 ADV_PROGS |
| aug_climb | 增和弦往上爬 | I I+ I6 I7 | major | jazz | 網站 ADV_PROGS |
| ballad_add9 | 抒情 add9／maj9 | Iadd9 V vi(add9) IVmaj9 | major | ballad | 網站 ADV_PROGS |

**合併規則：** `seq` 相同的視為同一個模板，`aliases` 保留其他名稱。顯示時以網站名稱為主名；`styles` 取聯集。

#### 2.5.2 級數 token 文法

這套文法同時相容網站 `parseNumeral` 和既有 `progressionChords`。

```
token   := acc? roman quality? ("/" acc? digit)?        # 網站寫法：V/7、iii/5、ii7、II7sus4、♭VII7
         | acc? digit quality? ("/" acc? digit)?        # 既有 Nashville：5/7、6m、2m7、1maj7
acc     := "#" | "b" | "♯" | "♭"
roman   := I | II | III | IV | V | VI | VII（大小寫表示大三或小三；後面可接 "°" 或 "ø"）
quality := theory.js 可正規化的任何品質字串
```

- roman 大寫且沒有品質 → 大三；小寫 → 小三；`°` → dim；`ø` → m7b5。
- roman 後面接 `7`：大寫 → 屬七；小寫 → m7；`°7` → dim7；`ø7` → m7b5（同網站 `degreeChordName` 的 ext=7 規則）。
- `/digit` 永遠是**低音級數**。副屬和弦一律寫成絕對級數（`VI7`、`III7`），另外用 `label:"V7/ii"` 顯示，避免「V/V」到底是低音還是副屬的歧義。
- 小調模板用主音級數（`i VI III VII`）。數字 token 照既有習慣用關係大調（`6m 4 1 5`）。解析時看 token 類型決定基準。

#### 2.5.3 段落模板比對（F-e3）

```
seq = 段落和弦 → 合併連續相同 → 轉成 (o, family) 序列（帶低音）
for tpl in progressions (同調式):
    for rot in range(len(tpl)):                 # 循環旋轉
        cost = 編輯距離(seq, tile(tpl rotated, 長度 ≥ len(seq)))
        替換成本：完全相同 0；同根不同品質（C↔Cmaj7）0.2；
                 同根不同低音 0.2；同功能（I↔vi）0.5；其他 1
        插入或刪除：0.7
    sim = 1 − cost / len(seq)
取 sim ≥ 0.6 的前 3 名；輸出「這段是 1564 的變形（85%）」
```

#### 2.5.4 整段換進行的對應模式（F-e2）

- `positions`（既有預設）：沿用 `planProgression`，依出現次數循環，原本連續相同的和弦保持相同。
- `bars`（新增）：先算段落的和聲節奏 h（最常見的和弦長度，單位是拍），模板每個和弦佔 h 拍。依小節和拍位重寫和弦；原本沒有和弦的位置要**新增** `[X]`。只有旋律行（有 tick）能用；和弦歌詞行退回 `positions`。
- `keep_cadence`：段落最後一個和弦是 I 或 V 時保留原和弦，避免把終止式換掉。

#### 2.5.5 片段改寫規則（F-e4）

| ID | 樣式（級數） | 改寫 | 條件 | 風格 | why |
|---|---|---|---|---|---|
| RW-1 | V（≥4 拍）→ I | ii7（前半）V7（後半）→ I | — | jazz、pop、worship | 「前半拍換成 ii7，變成 2–5–1，回家更順」 |
| RW-2 | X → Y，X 根音＝Y＋7 且 Y∈{ii,iii,IV,V,vi} | X 改成屬七 | §2.2.2 | pop、jazz | 「把 X 改成屬七，更想往 Y 走」 |
| RW-3 | IV → I（終止） | IV → iv → I | IV ≥2 拍 | ballad、worship | 既有 iv 的 why |
| RW-4 | V → I（段落結尾） | V7sus4 → V7 → I | V ≥2 拍 | 全部 | 「先懸著再解決」 |
| RW-5 | I（≥2 小節） | I → vi（第 2 小節） | 旋律相容 | pop | 「長的主和弦後半換 vi，增加流動」 |
| RW-6 | I（≥2 小節，段落開頭） | I → I/3 → IV → V（填滿兩小節） | — | worship | 「低音 1→3→4→5 一路往上」 |
| RW-7 | V → vi（假終止） | 不改，標示並給替代 V → IV/V → I | — | — | 「這裡是假終止（V 去 vi），想要確定回家可以改成…」 |

#### 2.5.6 終止式偵測（F-e5）

**樂句邊界**由以下任一條件決定：行尾、段落尾、`||` 或 `|]`、和弦落在 ≥2 拍的長音上、下一行是新段落標題。

| 名稱（中文） | 判斷（邊界前最後兩個和弦） | 補充 |
|---|---|---|
| 正格終止（完全） | V(7) → I，兩個都原位，且旋律最後一音＝1 | 有旋律才分完全或不完全 |
| 正格終止（不完全） | V(7) → I，其他情況；或 vii° → I | |
| 變格終止（阿們終止） | IV → I | |
| 小調變格 | iv → I（大調借用） | |
| 半終止 | 邊界停在 V（或 V7、Vsus4、IV/V） | |
| 假終止（阻礙終止） | V → vi（或 V → ♭VI） | |
| ♭VI–♭VII–I | 三個和弦連續 | 「史詩感、電玩感」 |
| 小調正格 | V(7) → i | |

#### 2.5.7 Turnaround（F-e6）

段落最後 1～2 小節，且下一段是反覆或從 I 開始時：

| ID | 進行 | 風格 | why |
|---|---|---|---|
| TA-1 | I – vi – ii – V | pop、jazz | 「繞一圈又回到 I」（網站 1625 note） |
| TA-2 | I – VI7 – ii7 – V7 | jazz | 「把 vi 換成 VI7，更有推力」 |
| TA-3 | iii7 – VI7 – ii7 – V7 | jazz | 「一路五度圈回家」 |
| TA-4 | IV/V（一小節） | worship | 「最後一個 I 和弦前面放 IV/V」 |
| TA-5 | V7sus4 → V7 | 全部 | 「懸著再回家」 |

**轉調銜接 MOD-1：** 新調 K'，在新段落前插一小節「K' 的 V7sus4 → V7」（G→A 調插 E7sus4 → E7）。照網站「轉調（升 key）」原文。

**前奏 INTRO-1：** 照網站「最簡單的前奏」：拿副歌最後 4 小節（或主歌前 4 小節），最後一個和弦改成 V 或 Vsus4。

### 2.6 吉他可彈性最佳化（類別 f）

#### 2.6.1 單一指法成本 `cost_voicing(v, ctx)`

`frets[6]` 由第 6 弦到第 1 弦，`null`＝不彈；`fingers[6]`；`kind` 用網站的 o、b、e、s。

| 項目 | 計算 | 權重（預設） |
|---|---|---|
| 橫按 | 同一根手指按 ≥2 弦（網站 `dsIsBarre`）。橫跨 ≥5 弦算大橫按，否則算小橫按 | 大橫按 +4，小橫按 +2 |
| 跨度 | span＝max(fret>0)−min(fret>0)，超過 3 的部分 | +2 ×（span−3） |
| 把位 | base fret >5 +1；>9 +2 | — |
| 手指數 | 超過 3 根的部分 | +0.5 × 每根 |
| 中間悶弦 | 兩條有彈的弦之間有 `x`（刷弦時很難避開） | +2 × 每條 |
| 低音錯誤 | 最低音 ≠ 和弦應有的低音（斜線指定的低音，或根音） | 斜線和弦 +3；一般和弦 +1（網站：最低音不是根音「比較飄」，分散和弦時拇指會彈到它） |
| 缺必要音 | 少了 `must` 音（網站 `DS_MUST`；沒寫就用：根音、三音、七音和名字上的延伸音） | 不合法（∞）。只有省略 5 或 9 合規，見 §2.7 省略順序 |
| 空弦 | 每條空弦 | −0.3（風格 folk、worship 時 −0.5） |
| 使用者會這個按法 | `known_voicings` 有這個和弦 | −3；有 `--known` 但不在裡面 +2 |
| 使用者偏好按法 | 網站 `voicePref`（「設成我的按法」） | −1 |
| `chord:` header 指定 | 譜面指定的按法 | 強制使用 |

**難度等級**（給簡化和 UI 用）：

| 等級 | 條件 | 標籤 |
|---|---|---|
| L1 | 成本 ≤1，且是開放按法 | 入門 |
| L2 | ≤3（開放的七和弦、sus、add9，或簡易按法） | 簡單 |
| L3 | ≤6（E 型、A 型橫按） | 橫按 |
| L4 | >6 | 進階 |

#### 2.6.2 換和弦成本 `cost_change(A, B, beats)`

沿用網站 `analyzeChange` 的分類，每根手指 k=1..4：

| 狀態 | 定義（網站） | 成本 |
|---|---|---|
| stay 不動 | 兩個和弦同一根手指在同弦同格 | 0 |
| slide 滑過去 | 同一根手指在同一條弦換格 | 0.5 |
| lift 放開 | B 用不到這根手指 | 0.2 |
| new 新放下 | A 沒用、B 要用 | 1.0 |
| move 移動 | 其他情況 | 1.5 |
| shift 手型不變平移 | 整組 (弦,格,指) 平移 ±1～2 條弦，或 ±1～7 格 | 總成本改成 1.0（取代上面各項加總） |

再加：
- B 是橫按且 move＋new ≥2：+1。
- 把位跳躍 |baseA−baseB|：×0.3。
- **時間壓力：** A 的時值 <2 拍 ×1.5；<1 拍 ×2。

網站對使用者顯示的難度文字照用：moving ≤1「簡單」、=2「中等」、≥3 或橫按「比較難」、shift「簡單（手型不變）」。換和弦提示也照網站的「低音先到位」句型（`bassTip`）。

#### 2.6.3 Capo 建議（F-f4，一般化網站 `capoOptions`）

```
for capo in 0..max_capo(7):
    shape_key = key − capo
    total = Σ_occ  w(occ) · min_v cost_voicing(v(transpose(chord, −capo)))   # w：時值（拍）或 1
          + Σ_相鄰 cost_change（用 Viterbi 選出的指法）
          + capo_penalty(capo)
capo_penalty(c) = c × 0.4 ；c == 0 時 −3 ；c > 5 時每格再 +1      # 網站：「capo 超過第 7 格聲音太細」
可選限制：shape_key ∈ {C, G, D, A, E}（網站 FAMILIES），可用 --shapes 改；小調先換成關係大調
輸出：前 3 名 {capo, shape_key, total, 橫按數, 沒收錄數, 每個和弦的手型名}
```

**和網站的對應：** 網站分數是「調內主要和弦的橫按數×3＋capo−(capo==0?3:0)」，只看 I、IV、V、vi 四個和弦。這裡改成看**這首歌實際用到的和弦**，加上時值權重和轉換成本。純「橫按數」可以當 `--simple` 模式保留，方便和網站結果對照。

**移調建議（F-f5）：** 同一個迴圈改成 12 種移調（實際音高改變），排序鍵沿用網站 `keySuggestions`（沒收錄數 → 橫按數 → 移動距離）。有旋律時再加音域分數：旋律最高、最低 MIDI 落在 `voice_range`（預設 G3～D5，可設定）之外，每超出一個半音 +2。

#### 2.6.4 更好按的近親替代（F-f6，網站 `substituteFor`）

| 原和弦（沒有開放按法） | 依序試 | why |
|---|---|---|
| 大三（F、B♭…） | maj7 → add9 → sus2（要有開放按法） | 「不用橫按的近親：Fmaj7 只要三根手指，聲音更柔」 |
| 小三（Bm、F♯m…） | m7（要有開放按法，例如 Bm7 x20202） | 「Bm7 不用橫按，聽起來更柔」 |

風格 jazz、ballad 時信心較高；folk 時信心較低。還要過旋律檢查（例如旋律在 F 上唱 E 時 Fmaj7 很好；唱 D 時 Fmaj7 和 add9 都比 sus2 合適）。

#### 2.6.5 指型家族（F-f8）

**G 家族**（網站原文「無名指、小指固定按第 2、1 弦第 3 格，只動另外兩根手指」）：

| 級數 | 和弦 | frets（6→1） |
|---|---|---|
| I | G | 3 2 0 0 3 3 |
| IV | Cadd9 | x 3 2 0 3 3 |
| vi | Em7 | 0 2 2 0 3 3 |
| V | Dsus4 | x x 0 2 3 3 |
| V | D | x x 0 2 3 2 |
| I/3 | G/B | x 2 0 0 3 3 |
| II7sus4 | A7sus4 | x 0 2 0 3 3 |
| ii | Am7 | x 0 2 0 1 3 |

觸發條件：shape_key＝G（直接 G 調，或 capo 後是 G 手型），且風格是 worship 或使用者勾選。整組替換時要同時改和弦**名稱**，例如 C → Cadd9、Em → Em7。這是「美化＋可彈性」的組合建議，why：「G 家族：無名指、小指不動，換和弦超順，高音一直有亮亮的兩個音」。

**其他調**照網站的提示：「想要 X 調又想用 G 家族的手型：capo 夾第 n 格」。

### 2.7 鋼琴聲部優化（類別 g）

**現況**（`piano.js voiceRH`，貪婪法）：
- `target = clamp(prevTop, 69, 76)`（沒有前一個和弦時用 72）。
- `cost = |top−target|×2 + max(0,spread−12)×3 + (top>76 ? (top−76)×3 : 0) + (top<67 ? (67−top)×2 : 0) + (bottom<62 ? 2 : 0)`。
- 右手範圍 60–81，最多 4 音，先省根音、再省 5 音。
- 左手 `voiceLH`：低音 pc 放在 E2..D♯3（40–51）。

**建議的正式成本式**（全部權重放在 `voicing_prefs.json piano`）：

```
狀態 s_i = (RH 音集合 R_i（3～4 音，60..81）, LH 低音 L_i)
候選 R：必要音 = 3音 + 7音 + 名稱延伸音；依省略順序（根音 → 5 → 9/11，網站規則）補到 3～4 音；
        列出所有轉位，開放和密集排列都算（spread ≤ 14）

C(s_{i-1}, s_i) =
   w_move   · Σ |Δ|，用最小成本配對（音數不同時，多出的音配到虛擬音，成本 3）   # 預設 1.0
 + w_top    · |top_i − top_{i-1}|                                           # 2.0（頂音平順）
 − w_common · (保留在同一 MIDI 的共同音數)                                    # 1.0
 + w_par    · [外聲部（L 與 RH 頂音）平行五度或八度]                          # 6
 + w_par_in · [RH 內部任兩聲部平行五度或八度]                                 # 2
 + w_res    · [前一個和弦的 7 音（或導音）沒有級進解決：7 音要往下 1～2 半音，導音要往上 1 半音]   # 2
 + w_range  · (max(0, top−76)·3 + max(0, 67−top)·2 + (bottom<62 ? 2 : 0))   # 沿用現行
 + w_spread · max(0, spread−12)·3                                           # 沿用現行
 + w_low    · [L 和 RH 最低音距離 < 7 半音，且 RH 最低音 < 55]（低音區太擠會混）   # 3
 + w_double · [大三和弦的三音或導音在兩手重複]                                # 2
 + w_melody · [有旋律時：RH 頂音 ≥ 該時點的旋律音（蓋過旋律）]                 # 5

起點：C(∅, s_0) 只算範圍、spread 和 |top_0 − 72|×1
解法：Viterbi，每個和弦約 20～60 個候選，計算量很小
左手：預設 L = 斜線低音或根音，放在 40..51；若和前一個 L 跳超過 7 半音，就試另一個八度（28..39 或 52..55），挑 |ΔL| 較小的
```

輸出每個和弦段的 `rh:[midi]`、`lh:[midi]`，給 `piano.js` 直接畫。`--greedy` 保留現行演算法當對照。

### 2.8 和弦簡化（類別 h）

#### 2.8.1 剝延伸音對照（F-h1）

| 原品質 | → level `basic`（保留七和弦） | → level `triad`（只剩三和弦） |
|---|---|---|
| maj7、maj9、maj13、maj7♯11、6、6/9、add9 | maj7 → maj7；其餘 → 大三 | 大三 |
| sus2、sus4 | 保留（L2 的開放按法多半簡單） | 大三 |
| 7、9、11、13、7♭9、7♯9、7♭5、7♯5 | 7 | 大三（V7 可設定保留 7：網站 6＋2 本來就包含 V7） |
| 7sus4、9sus4 | 7sus4 → 7 | 大三 |
| m7、m9、m11、m13、madd9、m6 | m7 | m |
| mmaj7（mM7） | m | m |
| m7b5 | m7b5 | **dim → 再看功能**：大調 vii° → V（網站「流行歌幾乎都用 V7 代替」）；小調 ii° → iv |
| dim | dim | 大調 vii° → V；其他（經過用）→ 刪掉這個和弦，時值併入前一個和弦 |
| dim7（經過） | 保留 | 刪掉併入前一個，或換成「下一個和弦的 V7」（C♯dim7＝A7♭9 去掉根音，接 Dm）；`--dim7 drop`／`--dim7 dom` 可選 |
| aug | 大三 | 大三 |
| 5 | 依調內三音補成大三或小三 | 同左 |

#### 2.8.2 斜線和弦簡化（F-h2）

- 轉位型 X/Y → X（既有 S-A1 why「拿掉低音，回到基本和弦」）。
- IV/V 型（F/G）→ V（G）；level `basic` 時 → V7sus4（G7sus4）。
- 外加低音型（C/B、G/F、Am/G）→ X。

#### 2.8.3 限定「我會的和弦」（F-h3）

```
input: song, known: set[ChordName]（例如 C G Am F 或預設組）, options
1. 先簡化：對每個和弦套 §2.8.1、§2.8.2，簡化結果在 known 裡就停
2. 同功能替代：依 §2.2.1 找同功能、在 known 裡、旋律衝突最低的和弦
   （例如 F 不會 → Dm（ii）；Bm（G 調 iii）→ G 或 Em）
3. 簡易按法：允許的話，橫按和弦改用簡易按法（網站 EASY_CURATED，例如簡易 F xx3211）
   但和弦名不變；known 支援「F(easy)」寫法
4. capo 或移調搜尋：對 capo 0..7（或移調 −5..+6）重做 1～3，
   取「未解決數最少 → 替換數最少 → capo 最低」
output: plan（每處替換＋理由）、unresolved（仍不在 known 的和弦）、建議的 capo
```

**預設組**（known_sets.json，資料取自網站）：

| id | 名稱 | 和弦 |
|---|---|---|
| c_6p2 | C 調 6＋2 | C Dm Em F G Am G7 E7 |
| g_6p2 | G 調 6＋2 | G Am Bm C D Em D7 B7 |
| open8 | 入門 8 個 | C G Am Em D Dm E A |
| g_family | G 家族 | G Cadd9 Em7 Dsus4 D G/B A7sus4 Am7 |
| learn_c | C 調學習順序 | Am Em C G Dm F(easy)（網站 `LEARN_ORDER`） |

### 2.9 和弦偵測與校正（類別 i）

#### 2.9.1 調性偵測（F-i1）

```
for k in 24 keys:
  score = 0
  for occ:
    w = 時值（拍）；沒有時值的行用 1
    f = +1.0  調內和弦，品質正確（延伸音全在調內）
        +0.8  調內和弦，但延伸音有調外音
        +0.6  常見調外和弦：副屬（大三或屬七，根音在大調 2、3、6、7 級）、
              大調借用（iv、♭VI、♭VII）、小調 V、V7、vii°7
        −0.5  其他
    score += w·f
  score /= Σw
  加分：第一個和弦是主和弦 +0.15、最後一個和弦是主和弦 +0.25、
        每次 V(7)→I 根音進行 +0.05（上限 0.3）、
        小調：出現 V 大三或 V7 每次 +0.05（上限 0.2）、
        有旋律時：最後一個音的 deg_r = 6 → 小調 +0.2；= 1 → 大調 +0.2
信心 = softmax(score × 8)
```

和 `key:` 比對時：
- 第一名不是 header 的調，而且領先 >0.15：提出「可能標錯調」。
- 只差在關係大小調（調號相同）：提出「可能是 {Xm}（關係小調）」。依 spec 第 203 行規則，小調結尾在 6 時應寫 `Xm`。

#### 2.9.2 OCR 誤讀（F-i2）

| 類型 | 混淆（雙向） |
|---|---|
| 字元 | m↔rn、m↔n、7↔1↔l↔I↔/、B↔8、b↔6、♭↔b、#↔H↔♯、G↔C↔6、D↔O↔0、E↔F、A↔4、2↔Z、5↔S、9↔g |
| 上標遺失 | Em7→Em、G7→G、Cmaj7→C、Dsus4→D、Cadd9→C、Am7→Am |
| 斜線 | X/Y→X（低音遺失）、X/Y→XY、`/` 被讀成 `1` 或 `l` |
| 品質寫法 | maj7↔mai7↔ma7、sus4↔sus、dim↔o↔°、add9↔add 9 |
| 根音字母 | 相鄰字母或形似字母 C↔G、E↔F |

```
for occ in song:
  cands = 對 occ.name 做 1～2 次混淆替換或刪除，取可解析而且 ≠ 原名的結果
  for c in cands:
    Δ = fit(c) − fit(occ)
    fit(x) = 0.5·key_fit(x) + 0.3·melody_fit(x, occ.span) + 0.2·bigram_fit(prev, x, next)
    # bigram_fit：從 progressions.json 統計級數二元組的頻率（加 Laplace 平滑）
  提出 Δ ≥ 0.25 的最佳候選；原名無法解析時，提出所有可解析的候選
```

**輸出一律只是建議**，要人工確認。可以和 edit.js 的驗證模式（`# ?`、`# ✓`）整合：被提出的位置加上 `# ?` 標記。

**Em7 和 Em 這種「上標遺失」只靠旋律判斷：** 和弦時值內，強拍或長音唱到 D 時，Em7 的 melody_fit 較高，就提出；否則不提，因為兩者都合理。

#### 2.9.3 和弦對旋律衝突（F-i3）

旋律音 pc 的算法：`pc = relMajor.pc + MAJOR_STEPS[deg−1] + acc`。音符相對和弦根音的音程 `iv = (pc − root) mod 12`，查下表得到嚴重度：

| 家族 | 和弦音（0） | 可用張力（0.1） | 輕微（0.4） | 避免（1.0） |
|---|---|---|---|---|
| major | 0 4 7 | 2、9；11（I、IV 才算） | 6（IV 上視為張力 0.1）、10 | 5（四音蓋三音）、1、3、8 |
| minor | 0 3 7 | 2、5、10 | 9（ii 上算張力） | 1、4、8（iii 上的 ♭6）、11 |
| dom | 0 4 7 10 | 2、9 | 1、3、8（小調 V 或 jazz 時算張力） | 5（沒掛留時）、11 |
| dim、m7b5 | 0 3 6（10） | 2、5、9 | — | 4、7、11 |
| sus4 | 0 5 7 | 2、10 | 9 | 3、4（強拍時改提示「要解決成大三」） |
| sus2 | 0 2 7 | 9、10、5 | 11 | 1（3、4 出現時視為 add9 或 sus 的經過，不算衝突） |

**加權：**
- 每個音的貢獻 = 嚴重度 × 時值權重（ticks/48，上限 2）× 拍位權重。
- 拍位權重：第 1 拍 1.0；4/4 的第 3 拍 0.8；其他拍頭 0.6；拍子中間 0.3。
- **非和弦音豁免：** 時值 ≤ 八分音符，且前後都是級進（經過音或鄰音）時 ×0.2。弱起或倚音不豁免。

**旗標條件：**
- 一個和弦時值內加總 ≥1.0，或
- 任一個「避免」音 ≥1 拍且在強拍。

**修正建議**（依序產生，各自再跑一次 fit）：
1. 改品質讓音變成和弦音：四音 → sus4；二音 → add9 或 sus2；七音 → maj7 或 7；六音 → 6。
2. 換成同功能、包含該音的調內和弦。
3. 把和弦移到該音之後（和弦落點錯位，常見於 OCR；edit.js 已有「◀ ▶ 移動和弦」功能）。

**melody_fit**（給 §4 排序用）：`1 − min(1, 加總 / 2)`。沒有旋律時固定 0.7（中性）。

### 2.10 進行分析（類別 j）

#### 2.10.1 標記

每個和弦輸出：
- `numeral`：roman、nashville 或 jianpu。
- `function`：T、S、D、chromatic，對應網站用語「在家、出門、想回家」。
- `label`：副屬寫成 V7/vi、借用寫成「借自小調 iv」、拿坡里寫成 N6。

偵測規則：
- **副屬：** 屬七或大三，不在調內，且下一個和弦根音＝本根音 −7 → `V/x`。下一個和弦不是目標時，標「V/x（未解決）」。
- **借用：** 不在調內，但在同主音另一個調式的調內和弦集合裡 → 借用。
- **經過減和弦：** dim 或 dim7，且下一個和弦根音＝本根音 +1 → `passing°`。

#### 2.10.2 顯示樣式

| 樣式 | 規則 | `key: Am` 時的 Am F C G |
|---|---|---|
| `roman` | 依主音（既有 `chordToNumeral`，網站寫法） | i VI III VII |
| `nashville` | 依主音的數字 | 1m 6 3 7 |
| `jianpu` | 依關係大調（既有 subst.js、台灣簡譜） | 6m 4 1 5 |

和簡譜檢視搭配時預設 `jianpu`，讓數字和簡譜的旋律數字同一個參考系。其他檢視預設 `roman`。

#### 2.10.3 段落和聲摘要

```
{ section, bars, chord_changes, changes_per_bar, typical_duration_beats,
  pct_change_on_beat1, unique_chords, first: "I", last: "V",
  loop: {period_bars: 4, repeats: 2, match: 0.9, seq: ["I","V","vi","IV"]},
  template: {id: "p1564", sim: 0.85},
  functions: {T: 0.45, S: 0.30, D: 0.20, chromatic: 0.05},
  cadences: [...], borrowed: [...], secondary: [...] }
```

**loop 的算法：** 依小節排出和弦序列（每小節取第 1 拍的和弦），找最小週期 p ∈ {1,2,4,8}，使相鄰週期的吻合率 ≥75%。

**限制：** 只有和弦歌詞行的段落沒有拍點，`bars`、`changes_per_bar` 等欄位填 `null`，只輸出序列層級的欄位。

---

## 3. 資料檔設計

原則：
- 程式碼裡**不出現**任何級數規則、why 字串、模板、權重。Python 和 JS 共用同一份 JSON，JS 用 `fetch('/data/...')` 或打包時內嵌。
- 每個檔都有 `"schema": "<名稱>/<版本>"`，方便日後遷移。

### 3.0 共用型別

```jsonc
// DegreeToken：§2.5.2 的文法字串，例如 "V/7"、"♯i°7"、"IVmaj7"、"6m"
// Styles：["worship","pop","folk","jazz","ballad","rock","blues","rnb"] 的子集合；"*" = 全部
// Level：1 入門、2 中級、3 進階
// Where：{"mode": "any|major|minor", "basis": "rel|tonic"}
//   basis = rel   → 級數用關係大調（調內和弦集規則）
//   basis = tonic → 級數用主音（調式專屬規則）
```

### 3.1 `data/subst_rules.json`

```jsonc
{
  "schema": "subst_rules/1",
  "families": {                       // 取代 subst.js family()
    "dim":   ["dim","m7b5","dim7"],
    "minor": ["m","m7","m9","m11","m13","madd9","m6","mmaj7"],
    "dom":   ["7","9","11","13","7sus4","9sus4","7b9","7#9","7#5","7b5"],
    "sus":   ["sus2","sus4"],
    "aug":   ["aug"],
    "power": ["5"],
    "major": ["","add9","maj7","maj9","maj13","6","69","maj7#11"]
  },
  "beautify": [                       // 類別 a
    {
      "id": "BEA-I-add9",
      "where": {"mode": "any", "basis": "rel"},
      "match": {"deg": 1, "family": "major", "quality_in": ["","add9","maj7","sus2","6"], "slash": false},
      "to": "Iadd9",                  // DegreeToken；或用 {"quality": "add9"} 只改品質
      "why": "更開闊、現代（主和弦最常用的美化）",
      "styles": ["*"], "style_boost": {"worship": 0.2, "pop": 0.1},
      "level": 1, "confidence": 0.85,
      "chromatic": false,             // false → 必須通過 diatonic_check
      "context": null,                // 例如 {"next_deg": [4,2]}、{"phrase_end": true}、{"min_beats": 2}
      "split": null,                  // 例如 {"parts": ["Isus4","I"]}：把原和弦時值拆成兩半
      "source": "subst.js S-A2",
      "legacy": true                  // 既有規則（UI 可以標示）
    }
  ],
  "by_quality": { "major": [{"quality":"add9","why":"亮、開闊，敬拜最愛","open_only":true}] },  // 網站 FLAVOR 的備援
  "slash":  [ /* S-A1、F-a5 的規則，結構同 beautify，match 改用 {"slash_type": "inversion|added|iv_v"} */ ],
  "functional": [ /* 類別 b，結構同 beautify，多了 "group": "T|S|D"、"common_tones": 2 */ ],
  "secondary":  { "targets": [2,4,5,7,9], "modes": ["replace_quality","insert","insert_ii_v"],
                  "why": {"replace_quality": "把 {A} 改成屬七，更想往 {B} 走（V/{bdeg}）",
                          "insert": "插一個 {B} 的屬和弦，像替 {B} 開門"},
                  "confidence": {"replace_quality": 0.75, "insert": 0.6, "insert_ii_v": 0.4},
                  "min_beats": {"insert": 2, "insert_ii_v": 4} },
  "passing": [                         // 類別 c
    {
      "id": "S-P1",
      "where": {"mode": "any", "basis": "rel"},
      "from": {"deg": 1, "family": "major"}, "to": {"deg": 6, "family": "minor"},
      "insert": ["V/7"],              // 一到多個 DegreeToken（N9 是兩個）
      "why": "I → V/7 → vi：低音 1→7→6 一階一階往下",
      "min_ticks": 72, "min_syllables": 2,
      "styles": ["*"], "level": 1, "confidence": 0.85,
      "dom_as_major": true,           // 既有比對行為
      "source": "subst.js PASS[0]", "legacy": true
    }
  ],
  "same_root": [ /* N11 sus 走法、N12 line cliché、N13：{"id","match":{"family","min_beats"},"seq":["Xsus4","X","Xsus2"],"why",...} */ ],
  "bass_walk": { "costs": {"inv1":1.0,"inv2":2.5,"inv2_passing":0.8,"inv3":1.5,"inv3_no_step_down":3,
                           "move":{"0":0.6,"1":0,"2":0,"3":1,"4":1,"5":0.5,"6":3,"7":0.5,"far":2},
                           "edge_root_position":10, "unplayable_slash":5},
                 "min_gain": 1.5,
                 "why_template": "{A} → {X} → {B}：低音 {a}→{m}→{b} 一階一階{dir}",
                 "pedal": [ /* PD-1、PD-2 */ ] },
  "slash_types": {
    "inversion": "低音 {Y} 是這個和弦本來就有的{tone}，和弦沒變，只是換了最低音，讓低音走得順。",
    "iv_v":      "低音 {Y} 比根音高一個全音，聽起來像 {Y}7sus4／{Y}11：柔柔的張力，常放在回主和弦之前（G/A → D、F/G → C）。",
    "added":     "低音 {Y} 不在這個和弦裡，會變成新的顏色，常用在段落結尾、準備回到主和弦。"
  },
  "reharm_patterns": [ /* RW-*、TA-*、MOD-1、INTRO-1：{"id","pattern":["V:min_beats=4","I"],"rewrite":["ii7:half","V7:half","I"],"why",...} */ ],
  "cadences": [ {"id":"PAC","name":"正格終止（完全）","seq":["V|V7","I"],"require":{"root_position":true,"melody_last_deg":1}} ],
  "playability_subs": [ {"family":"major","try":["maj7","add9","sus2"],"why":"不用橫按的近親：{to} 只要三根手指，聲音更柔"} ],
  "simplify": { /* §2.8.1 的對照：{"maj7":{"basic":"maj7","triad":""}, ...}、"slash": {...}、"dim7": "drop|dom" */ },
  "functions": { "major": {"1":"T","2":"S","3":"T","4":"S","5":"D","6":"T","7":"D"},
                 "minor": {"1":"T","2":"S","3":"T","4":"S","5":"D","6":"S","7":"D"},
                 "labels": {"T":"在家","S":"出門","D":"想回家"} },
  "key_detect": { "fit": {"diatonic":1.0,"diatonic_ext_out":0.8,"common_chromatic":0.6,"other":-0.5},
                  "bonus": {"first_tonic":0.15,"last_tonic":0.25,"v_i":0.05,"v_i_cap":0.3,
                            "minor_V":0.05,"minor_V_cap":0.2,"melody_end":0.2},
                  "softmax_temp": 8, "warn_margin": 0.15 }
}
```

**完整範例（一條功能替代規則）：**

```json
{
  "id": "FN-2",
  "where": {"mode": "any", "basis": "rel"},
  "match": {"deg": 1, "family": "major", "slash": false},
  "to": "iii",
  "group": "T",
  "common_tones": 2,
  "why": "比 I 憂鬱一點（同功能替代 I→iii）",
  "styles": ["pop", "ballad"],
  "style_boost": {"ballad": 0.1},
  "level": 1,
  "confidence": 0.55,
  "chromatic": false,
  "context": {"not_first": true, "not_last": true, "melody_avoid_degs_strong": [1]},
  "split": null,
  "source": "new",
  "legacy": false
}
```

### 3.2 `data/progressions.json`

```jsonc
{
  "schema": "progressions/1",
  "templates": [
    {
      "id": "p15_7_64",
      "name": "1 – 5/7 – 6 – 4（走低音）",
      "aliases": ["1 – 5/7 – 6 – 4（走低音）[敬拜]"],
      "mode": "major",
      "seq": ["I", "V/7", "vi", "IV"],          // §2.5.2 文法（主音級數）
      "spec": "1 5/7 6m 4",                      // 既有 Nashville（關係大調）寫法，相容 subst.js
      "tags": ["必學", "超好聽"],
      "styles": ["worship", "pop"],
      "note": "1564 把 V 換成 V/7：低音 1 → 7 → 6，走起來很順。",
      "note_alt": {"worship": "低音 1 → 7 → 6 → 4 一路往下，最萬用的敬拜分散。"},
      "level": 1,
      "loopable": true,
      "source": ["guitar-site PROGRESSIONS", "guitar-site WORSHIP_PROGS"],
      "legacy_id": null
    }
  ],
  "bigram_counts": null                        // 由 scripts/ 統計後產生，給 OCR 的 bigram_fit 用
}
```

舊 id 要保留對應（`p1611`→`p1625`），既有 UI 的選項值才不會壞。

### 3.3 `data/voicing_prefs.json`

```jsonc
{
  "schema": "voicing_prefs/1",
  "guitar": {
    "tuning": [40, 45, 50, 55, 59, 64],
    "cost": {"barre_full": 4, "barre_partial": 2, "span_over3": 2, "base_gt5": 1, "base_gt9": 2,
             "finger_over3": 0.5, "inner_mute": 2, "wrong_bass_slash": 3, "wrong_bass_plain": 1,
             "open_string": -0.3, "open_string_folk": -0.5, "known": -3, "unknown_when_known_set": 2,
             "preferred": -1},
    "levels": [{"max": 1, "label": "入門", "require_open": true}, {"max": 3, "label": "簡單"},
               {"max": 6, "label": "橫按"}, {"max": 999, "label": "進階"}],
    "change": {"stay": 0, "slide": 0.5, "lift": 0.2, "new": 1, "move": 1.5, "shift": 1,
               "barre_target_moving2": 1, "position_jump": 0.3,
               "time_pressure": [{"lt_beats": 1, "mul": 2}, {"lt_beats": 2, "mul": 1.5}],
               "level_text": {"le1": "簡單", "eq2": "中等", "ge3": "比較難", "shift": "簡單（手型不變）"}},
    "open_only_filter": {"has_open_string": true, "max_fret": 4},
    "families": {
      "g_family": {"name": "G 家族", "shape_key": "G", "styles": ["worship"],
                   "why": "G 家族：無名指、小指不動，換和弦超順，高音一直有亮亮的兩個音",
                   "map": {"I": {"name": "G", "frets": "320033", "fingers": "210034"},
                           "IV": {"name": "Cadd9", "frets": "x32033", "fingers": "x21034"},
                           "vi": {"name": "Em7", "frets": "022033", "fingers": "012034"},
                           "V": {"name": "Dsus4", "frets": "xx0233", "fingers": "xx0134"},
                           "I/3": {"name": "G/B", "frets": "x20033", "fingers": "x10034"},
                           "ii": {"name": "Am7", "frets": "x02013", "fingers": "x02014"}}}
    }
  },
  "capo": {"max": 7, "per_fret": 0.4, "zero_bonus": -3, "over5_extra": 1,
           "shape_keys": ["C", "G", "D", "A", "E"], "voice_range": [55, 74], "out_of_range_per_semi": 2},
  "timing": {"min_insert_ticks": 72, "quarter_ticks": 48, "min_syllables": 2},
  "piano": {"rh_range": [60, 81], "lh_range": [40, 51], "max_notes": 4, "max_spread": 14,
            "w": {"move": 1.0, "top": 2.0, "common": 1.0, "par_outer": 6, "par_inner": 2, "resolve": 2,
                  "range_hi": 3, "range_lo": 2, "hi": 76, "lo": 67, "bottom_min": 62, "bottom_pen": 2,
                  "spread": 3, "low_cluster": 3, "double": 2, "melody": 5},
            "omit_order": ["root_if_lh", "5", "9", "11"], "start_top": 72, "algorithm": "viterbi"},
  "ukulele": {"tuning": [67, 60, 64, 69], "cost": "inherit:guitar", "notes": "P2"}
}
```

### 3.4 `data/chord_qualities.json`

這個檔把 theory.js、網站 DS_QUAL／DS_MUST／ADV_TYPES 合在一起。

```json
{
  "schema": "chord_qualities/1",
  "qualities": {
    "7b9": {
      "symbol": "7b9", "display": "7♭9", "zh": "屬七降九",
      "intervals": [0, 4, 7, 10, 13], "must": [0, 4, 10, 1],
      "family": "dom", "deg_text": "1 3 5 ♭7 ♭9",
      "feel": "非常有張力，帶點西班牙／爵士味。",
      "use": "小調的 V：E7♭9 → Am。也寫成 E7-9。上面四個音剛好是一個 dim7，所以吉他上很好按。",
      "aliases": ["7-9", "7(b9)"],
      "omit_order": ["5", "root_if_lh"],
      "simplify": {"basic": "7", "triad": ""}
    }
  }
}
```

`aliases` 要合併 theory.js 的 `QUALITY_ALIASES` 和網站的 `DS_SUFFIX`（例如 `Δ`、`j7`、`-7`、`ø`、`+5`、`add2`、`m(maj7)`）。

### 3.5 `data/clash_rules.json`

```json
{
  "schema": "clash_rules/1",
  "severity": {"chord": 0, "tension": 0.1, "mild": 0.4, "avoid": 1.0},
  "table": {
    "major": {"chord": [0,4,7], "tension": [2,9], "tension_if_deg": {"11": [1,4], "6": [4]},
              "mild": [6,10], "avoid": [5,1,3,8]}
  },
  "beat_weight": {"downbeat": 1.0, "beat3_44": 0.8, "beat": 0.6, "offbeat": 0.3},
  "dur_weight": {"per_quarter": 1.0, "cap": 2.0},
  "nct_exempt": {"max_ticks": 24, "stepwise_in_out": true, "mul": 0.2},
  "flag": {"sum_ge": 1.0, "single_avoid_min_ticks": 48, "strong_only": true},
  "fixes": [{"iv": 5, "family": "major", "to_quality": "sus4", "why": "旋律在四音：改成 sus4 剛好"}]
}
```

### 3.6 `data/ocr_confusions.json`

```json
{
  "schema": "ocr_confusions/1",
  "char": [["m","rn"],["m","n"],["7","1"],["7","/"],["1","l"],["B","8"],["b","6"],["#","H"],["G","C"],["D","O"],["E","F"],["A","4"],["2","Z"],["5","S"]],
  "drop_superscript": ["7","maj7","m7","sus4","sus2","add9","9","11","13","6"],
  "quality_variants": [["maj7","mai7"],["maj7","ma7"],["sus4","sus"],["dim","o"]],
  "max_edits": 2,
  "weights": {"key": 0.5, "melody": 0.3, "bigram": 0.2},
  "min_delta": 0.25
}
```

### 3.7 `data/known_sets.json`

```json
{
  "schema": "known_sets/1",
  "sets": [
    {"id": "c_6p2", "name": "C 調 6＋2", "chords": ["C","Dm","Em","F","G","Am","G7","E7"],
     "source": "guitar-site familyChords"},
    {"id": "g_family", "name": "G 家族", "chords": ["G","Cadd9","Em7","Dsus4","D","G/B","A7sus4","Am7"],
     "source": "guitar-site G_FAMILY"}
  ]
}
```

---

## 4. 評分與排序

### 4.1 分數

每個建議 s 都算 6 個子分數，範圍 0～1：

| 子分數 | 計算 | 權重 |
|---|---|---|
| `conf` | 規則的 `confidence`。動態規則（副屬、低音步進）依 §2.2.2、§2.4.1 給 | 0.35 |
| `style` | 規則的 `styles` 包含使用者風格：1；有 `*`：0.6；都不符合：0.2。再加 `style_boost[style]`，上限 1 | 0.20 |
| `melody` | §2.9.3 的 melody_fit；沒有旋律時 0.7 | 0.20 |
| `play` | 依樂器：吉他 `1 − min(1, cost_voicing/8)`，用結果和弦的最佳指法；鋼琴固定 0.9；不指定樂器時 0.8 | 0.10 |
| `context` | 位置適合度：sus4→I、IV/V 在段落尾 1.0；在段落中間 0.5。過渡和弦時值剛好夠 0.6；夠兩倍以上 1.0 | 0.10 |
| `level` | 規則等級 ≤ 使用者等級：1；高一級：0.4；高兩級：0 | 0.05 |

```
total = Σ w_k · sub_k
硬性過濾：
  melody < 0.4 且衝突在強拍 → 隱藏（--show-all 可顯示，並標「⚠ 和旋律衝突」）
  rule.avoid_styles 包含使用者風格 → 隱藏
  chromatic=false 但 diatonic_check 失敗 → 隱藏
去重：結果和弦相同時只留最高分，why 合併成「A；也可以看成 B」
每個和弦預設最多 5 個建議（和既有 UI 的下拉選單長度一致）；過渡和弦每對 from→to 最多 2 個
```

### 4.2 風格設定

| 風格（CLI 值） | 中文 | 加分 | 降分或排除 |
|---|---|---|---|
| `worship` | 敬拜 | add9、sus 走法、m11、IV/V、低音步進、G 家族、2–5 結尾、ii7/5 | tritone、7♯9、13（降分） |
| `pop` | 流行 | add9、maj7、借用 ♭VII／♭VI／iv、副屬（III7）、王道 4→5→6 | 7♭9、dim7 經過（降分） |
| `jazz` | 爵士 | 七和弦化、ii–V 化、tritone、經過減七、6/9、13、7♭9、後門 | add9 和 sus 走法（中性） |
| `folk` | 民謠 | 三和弦、sus4→大三、I/3、V/7、capo 開放和弦 | 延伸和弦、dim7、tritone（排除 jazz 類） |
| `ballad` | 抒情（日系、華語） | maj7、add9、4536、line cliché、iv 借用 | — |

風格可以從 header 讀（未來的 `style:` 欄，見 §7），或用 CLI 的 `--style` 指定。預設 `pop`。

### 4.3 難度（使用者等級）

| 等級 | 名稱 | 允許的規則 | 吉他指法上限 |
|---|---|---|---|
| 1 | 初級 | level 1 | L2 |
| 2 | 中級 | level ≤2 | L3 |
| 3 | 進階 | 全部 | L4 |

---

## 5. CLI 介面建議（`mst chords …`）

**共同旗標：**
- `--section NAME`：可重複；比對 `[Chorus]` 這類段名，不分大小寫，可以寫前綴。
- `--key K`：覆寫 header 的 `key:`。
- `--style worship|pop|jazz|folk|ballad`
- `--level 1|2|3`
- `--instrument guitar|piano|ukulele`
- `--json`：輸出 JSON；預設人類可讀的 zh-Hant。
- `--numerals roman|nashville|jianpu`

**共同的位置物件 `Loc`：**

```json
{"section": "Chorus", "section_index": 2, "ln": 14, "a": 3, "b": 7, "kind": "melody|chordlyric",
 "measure": 9, "tick": 96, "beats": 2.0}
```

`tick` 和 `beats` 在和弦歌詞行是 `null`。

### 5.1 `mst chords analyze FILE`

級數、功能、終止式、段落摘要（F-j1～j3、F-e3、F-e5）。

```json
{"key": "G", "mode": "major", "numerals": "roman",
 "chords": [{"name": "D/F#", "loc": {}, "numeral": "V/7", "function": "D", "label": null}],
 "sections": [{"section": "Chorus", "summary": {"template": {"id": "p15_7_64", "sim": 0.92}},
               "cadences": [{"type": "HC", "name": "半終止", "at": {}}]}]}
```

### 5.2 `mst chords key FILE`

調性偵測（F-i1）。

```json
{"header": "C", "candidates": [{"key": "Am", "score": 0.81, "conf": 0.62}, {"key": "C", "score": 0.74, "conf": 0.31}],
 "warning": "可能是 Am（關係小調）：最後停在 Am，而且出現 E7 三次"}
```

### 5.3 `mst chords check FILE [--melody] [--ocr] [--unparsed]`

不帶旗標時三項都做。

```json
{"clashes": [{"chord": "Em", "loc": {}, "notes": [{"deg": "1", "pc": 0, "iv": 8, "class": "avoid", "beat": 1, "ticks": 96}],
              "score": 2.0, "fixes": [{"to": "C/E", "why": "旋律在 1：改成 C/E 低音不變、音也對", "melody": 1.0}]}],
 "ocr": [{"name": "Em", "loc": {}, "candidates": [{"to": "Em7", "delta": 0.31, "why": "旋律在強拍唱 D（Em 的七音）"}]}],
 "unparsed": [{"name": "Gsus", "loc": {}, "hint": "Gsus4？"}]}
```

### 5.4 `mst chords suggest FILE [--kinds beautify,functional,secondary,passing,bass,reharm] [--max 5] [--show-all]`

這是既有 `suggestions(song)` 的擴充版，輸出形狀向下相容（`chords[].alts`、`passing[]`）。

```json
{"key": "G", "style": "worship",
 "chords": [{"name": "C", "count": 6, "alts": [
    {"id": "s:C:BEA-IV-maj7", "name": "Cmaj7", "kind": "beautify", "rule": "BEA-IV-maj7",
     "why": "IV 最常用的美化，柔而亮", "styles": ["*"], "level": 1, "legacy": true,
     "scores": {"conf": 0.85, "style": 0.6, "melody": 0.9, "play": 1.0, "context": 0.8, "level": 1}, "total": 0.83}]}],
 "passing": [{"id": "p:G>Em>D/F#", "from": "G", "to": "Em", "insert": ["D/F#"], "rule": "S-P1",
              "why": "I → V/7 → vi：低音 1→7→6 一階一階往下", "pairs": [{"a": {}, "b": {}, "fits": true}], "total": 0.88}],
 "reharm": [{"id": "r:Chorus:RW-1", "section": "Chorus", "at": {}, "from": ["D"], "to": ["Am7", "D7"], "why": "…", "total": 0.6}]}
```

### 5.5 `mst chords reharm FILE --section Chorus (--template ID | --spec "1 5/7 6m 4" | --auto) [--fit positions|bars] [--keep-cadence]`

```json
{"section": "Chorus", "template": "p15_7_64", "fit": "positions",
 "plan": [{"loc": {}, "from": "G", "to": "G"}, {"loc": {}, "from": "C", "to": "D/F#"}],
 "match_before": {"id": "p1564", "sim": 0.7}}
```

`--auto` 會列出前 3 個推薦的模板和各自的 plan。

### 5.6 `mst chords simplify FILE [--known C G Am F …] [--set c_6p2] [--to basic|triad] [--allow-easy] [--allow-capo] [--allow-transpose] [--dim7 drop|dom]`

```json
{"capo": 0, "transpose": 0,
 "plan": [{"loc": {}, "from": "Bm7", "to": "G", "step": "functional", "why": "Bm（iii）和 G（I）同功能；Bm 不在你會的和弦裡"},
          {"loc": {}, "from": "F", "to": "F", "voicing": "easy", "frets": "xx3211", "step": "easy", "why": "簡易 F：只彈細的 4 條弦"}],
 "unresolved": [{"name": "Ab", "count": 1}],
 "summary": {"replaced": 7, "unique_after": ["C", "G", "Am", "F"]}}
```

### 5.7 `mst chords capo FILE [--max-capo 7] [--shapes C,G,D,A,E] [--known …] [--simple] [--transpose]`

`--transpose` 改成算移調建議（F-f5）。

```json
{"sounding_key": "Eb",
 "options": [{"capo": 3, "shape_key": "C", "total": 11.2, "barre": 0, "missing": 0,
              "shapes": {"Eb": "C", "Cm": "Am", "Ab": "F", "Bb": "G"}, "best": true},
             {"capo": 1, "shape_key": "D", "total": 15.8, "barre": 1, "missing": 0}]}
```

### 5.8 `mst chords voicing FILE [--instrument guitar|piano] [--known …] [--prefer-family g_family] [--greedy]`

```json
{"instrument": "guitar", "capo": 0,
 "events": [{"loc": {}, "name": "Em7", "frets": "022033", "fingers": "012034", "level": "L1", "cost": 0.4,
             "change_from_prev": {"stay": 2, "slide": 0, "moving": 1, "text": "無名指不要動（第2弦第3格，兩個和弦都要按）"}}],
 "total_cost": 9.3}
```

鋼琴時每個 event 輸出 `{"rh": [64,67,71], "lh": [43]}`。

### 5.9 `mst chords apply FILE --id ID [--id ID …] [--plan plan.json] [--all|--first] (--out FILE | --in-place)`

套用 suggest、reharm、simplify 的輸出。內部依序呼叫 `replace_chord`、`apply_passing`、`apply_plan`，都是從檔尾往前改。`--in-place` 前先寫 `.bak`。

```json
{"applied": [{"id": "p:G>Em>D/F#", "n": 3}], "skipped": [{"id": "…", "reason": "時值太短，放不下過渡和弦"}]}
```

### 5.10 輔助指令

- `mst chords explain CHORD --key G [--next Em]`：單一和弦的建議，等於 edit.js 和弦編輯列的「更好聽的替代…」。
- `mst chords progressions [--mode major|minor] [--style worship] [--key G]`：列出模板，帶 `--key` 時換算成和弦名。

**Flask API 對應：** `POST /api/chords/<sub>`，body `{"text": "<mst>", "options": {…}}`，回傳和 CLI `--json` 相同的格式。這樣前端 JS 和 CLI 共用 Python 的實作；JS 端只保留即時性需求高的 `alternatives()`，讓編輯列不用打 API。

---

## 6. 和其他譜型的關係

| 功能 | 五線譜 staff | 簡譜 jianpu | 吉他和弦譜 chart | 吉他分散 TAB arp | 鋼琴簡化大譜表 piano | 練習播放器 |
|---|---|---|---|---|---|---|
| 美化、功能替代、過渡（a、b、c） | 和弦名改變 | 和弦名改變 | 和弦名＋和弦圖改變 | TAB 的格數改變 | RH 和 LH 改變 | 伴奏音改變；可用既有 `experimentPlay` 先試聽再套用 |
| 轉位和低音線（d） | 斜線和弦名 | 同左 | 斜線和弦圖（要有可彈指法） | **影響最大**：`T`（拇指）彈最低音，低音線直接聽得到 | LH 低音就是斜線低音 | 低音聲部改變 |
| 整段換進行（e） | 段落和弦全換 | 同左 | 同左 | 同左 | 同左 | 同左 |
| 吉他指法、capo、G 家族（f） | 不變（顯示實際音高的和弦名） | 不變 | **核心**：和弦圖、capo 標示（`capo:` header）、手型名 | **核心**：TAB 格數來自選定的指法 | 不影響 | 吉他音色的發聲音高由指法決定。capo 不改實際音高；移調會改 |
| 鋼琴聲部（g） | — | — | — | — | **核心**：取代 `voiceRH` | 鋼琴音色的伴奏 |
| 簡化、我會的和弦（h） | 和弦名 | 和弦名 | 和弦圖變簡單、可以標「簡易」 | TAB 用簡易按法時，網站提醒最低音可能不是根音（拇指會彈到） | RH 變三和弦 | 練習時用簡化版；可存成練習用版本，不覆蓋原譜 |
| 偵測、校正（i） | 衝突音可以標顏色 | 衝突數字可以標顏色 | 只能檢查和弦本身（沒有旋律） | 同左 | 同左 | 播放時可以用不同顏色顯示衝突小節 |
| 分析（j） | 級數可以顯示在和弦名下方 | **建議預設用 `jianpu` 樣式**，數字和簡譜同一個參考系 | 級數列（選用） | — | 級數列（選用） | 練習時顯示功能（家／出門／想回家） |

**層級限制**（spec 第 17–22 行）：
- 只有第 1 層（和弦歌詞行）的譜：沒有拍點、沒有旋律，所以 F-i3、F-e2 的 `bars` 模式、F-j3 的節奏欄位都不能用。其他功能可以。
- 有第 2 層旋律的譜：全部功能都能用。

---

## 7. 開放問題

| # | 問題 | 建議的預設 |
|---|---|---|
| Q1 | 吉他指法 DB 要不要直接匯入網站的 `CHORD_ROWS`（792 列、已逐弦驗算）？它比 chords.js 的 DB 完整很多，也帶 o／b／e／s 手型和來源。網站頁尾寫「僅供個人學習使用，請勿作商業用途或宣稱為己作」，但這是使用者自己的網站 | 請使用者確認。同意的話寫一支 `scripts/import_guitar_site.py`，轉成 `data/chords.json`，保留 `source` 欄位 |
| Q2 | 小調顯示要用主音級數（i VI III VII，網站）還是關係大調（6m 4 1 5，subst.js、簡譜）？ | 兩種都支援（§2.10.2）。簡譜檢視預設 `jianpu`，其他檢視預設 `roman`。請使用者確認 |
| Q3 | 要不要在 `.mst` header 加 `style:`（worship、pop…）和 `known:`（我會的和弦）？ | 建議加，寫進 MST-SPEC v2 的選用欄位。沒寫時 CLI 用預設值 |
| Q4 | spec 裡 `[Em7(C)]` 的括號是什麼意思？theory.js 把它解析成 `alt`。是 capo 手型名？還是替代和弦？ | 需要使用者說明。如果是「capo 手型名」，capo 建議（F-f4）的輸出就可以直接寫成這個格式 |
| Q5 | 簡化或替代的結果要覆蓋原譜，還是存成「練習版本」？ | 預設輸出到新檔（`--out`），`--in-place` 才覆蓋。練習播放器可以讀一份 overlay |
| Q6 | 整段換進行的 `bars` 模式會在原本沒有和弦的位置新增和弦，這可以接受嗎？ | 預設維持 `positions`（既有行為），`bars` 要明確指定 |
| Q7 | 「我會的和弦」要不要分「我會按法 X 的和弦 Y」，例如會簡易 F 但不會大橫按 F？ | 支援 `F(easy)` 寫法（§2.8.3） |
| Q8 | 風格 tag 要不要細分，例如 `worship` 再分抒情敬拜和快歌敬拜？ | 第一版只用 5 個，資料保留擴充空間 |
| Q9 | 衝突表的權重（§2.9.3）需要用真實譜例校正。目前只有 4 份譜例（`data/examples`） | 等 HANDOVER 提到的另外 10 份補齊，再用它們調參 |
| Q10 | 烏克麗麗和其他樂器（貝斯低音線）要做到什麼程度？ | 烏克麗麗先做指法和 capo（P2）。貝斯低音線可以直接拿 §2.4 的結果 |
| Q11 | JS 端要保留多少邏輯？ | 只保留 `alternatives()`（編輯列要即時）和顯示；其他走 Flask API。JS 的 `alternatives()` 也讀同一份 `subst_rules.json` |
| Q12 | 調性偵測發現和 header 不同時，要不要自動改 `key:`？ | 不自動改，只提示（因為改 key 會連帶改簡譜數字的解讀） |
