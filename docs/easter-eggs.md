# 限時彩蛋（投票日、聖誕、跨年煙火）與過期清單

> CLAUDE.md 只留摘要與地雷；這份是現行完整設計與過期後的刪除清單。改彩蛋、或過期後要刪之前先讀。

日期一律用台灣時間判斷、過期自動不再出現；網址加參數可以在期間外預覽。明年要再用就改日期。

## 聖誕節

全部彩蛋 **2026-12-21 ~ 12-26**（`script.js` 的 `XMAS_START_DATE`／`XMAS_END_DATE`，結束日 `2026-12-27` 不含當天）。下雪沒有自己的日期常數，`snowActive` 直接跟著 `xmasActive`。網址加 `?xmas=1` 預覽全部（含下雪），`?snow=1` 只預覽下雪。期間內載入時在 `<html>` 加 `xmas`（載入遮罩還蓋著，看不到換樣子的瞬間）。下面五項都跟隨同一段日期：

- **下雪**：`startSnow()` 在 `init()` 收掉載入遮罩後啟動，**只在期間內才動態載入** `vendor/pure-snow.js`／`vendor/pure-snow.css`（改自 jptip 專案的 pure-snow，改了什麼寫在兩個檔案的檔頭註解：不自動執行、不監聽 resize、雪花不要太淡太小、淺色主題用淡藍色雪花〔白色在米白底看不見〕、不用 drop-shadow 濾鏡）。數量用 `#snow` 的 `data-count` 控制：桌機 `SNOW_COUNT_DESKTOP`（60）、手機 `SNOW_COUNT_MOBILE`（30），實際雪花片數是 count − 1；開了「減少動態效果」就不下；`#snow` 點擊穿透、z-index 900。檔案放在 `vendor/`，沿用 `/vendor/*` 的 30 天快取，所以**改了內容要把 `script.js` 裡的 `?v=` 加一**（`check:versions` 已涵蓋 `link.href`）。
- **查詢鈕**（`#scheduleSubmitBtn`）的放大鏡換成樹（`fa-tree`）：圖示 class 集中在 `computeSubmitIconClass()` 這個單一決定點（聖誕期間優先回傳樹），查詢中的轉圈圈結束後也回到它，不要直接寫死放大鏡或在別處另開一條判斷。
- **分頁標題**的 💪 換成 🎄（只留一個 emoji；分店頁標題沒有 💪，就在前面補 🎄）。靜態 HTML 的 `<title>` 不變，爬蟲看到的不受影響。
- **標題「課表查詢」**改紅綠相間的 45° 斜紋（只有紅綠兩色、每條寬 14px，不要漸層）：`style.css` 的 `html.xmas .hero h1`。
- **最愛的顏色多一顆限時色票「紅綠斜紋」**（`xmas-stripe`，晶片加 `.fav-xmas-stripe`，不會動、45° 糖果斜紋，顏色是 `--xmas-stripe`）：只在期間內放在選色視窗**第一格**，並把最後一格的青色 `#207f8a` 藏起來（維持 14 顆）；`index.html` 的 `.xmas-only`／`.xmas-replaced` 由 `html.xmas` 切換，沒有 JS，期間後換回青色。**已存成紅綠斜紋的最愛不受影響**：晶片樣式與 `FAV_RAINBOW_CLASSES` 永久保留，過期後只是選色視窗選不到（編輯時整組不勾、儲存沿用原值）。

## 投票日（2026-11-28 縣市長選舉，只有當天）

`script.js` 的 `VOTE_START_DATE`／`VOTE_END_DATE`（`2026-11-29` 不含當天）；網址加 `?vote=1` 預覽。期間內在 `<html>` 加 `vote`，**查詢鈕整顆變成「圈選印章」**：白底、珊瑚色粗圓環貼齊按鈕邊緣、一條貫穿圓心的直線加一條從圓心往左下的斜線。

- 畫面全由 `style.css` 的 `html.vote #scheduleSubmitBtn` 處理，**JS 的圖示邏輯一行都沒改**：`<i>` 用 CSS 藏起來，印章畫在 `::before`（`mask` 加 `background:currentColor`，所以未選條件時自動變灰、深色模式有專門的灰；比按鈕大 2px 往外溢出再被 `overflow:hidden` 切掉，圓環才不會留白邊）。
- 查詢中（`.busy`）不套用，轉圈圈照舊顯示在珊瑚色底。按鈕的 `aria-label`「查詢課表」不變。分頁標題與提醒橫幅沒有改。
- **政治中立**：只用珊瑚與白，不用任何政黨色，不放候選人、政黨、民調。

## 跨年煙火（2026-12-31 00:00 ~ 2027-01-01 02:00）

`script.js` 的 `NEWYEAR_START`／`NEWYEAR_END`（`"2026-12-31 00:00"`／`"2027-01-01 02:00"`，台灣時間，字串比大小，結束時間不含那一分鐘），用 `common.js` 的 `taipeiNowStamp()` 判斷（`todayIso()` 只有日期，這個彩蛋要精確到幾點）；網址加 `?newyear=1` 預覽。

**流程**（`init()` 的 `finally`，收載入遮罩前後）：

1. 載入畫面（四塊色塊）還蓋著時，**淺色模式的使用者先由白漸變成黑**（`newYearPrepare()` → `newYearFadeTheme(true)`，約 1.2 秒，`NEWYEAR_FADE_MS`）。這是**暫時的深色，不寫 `wg_theme`**。
2. 收遮罩，放**一輪**煙火（發射 `SHOW_SECONDS`＝4 秒加最後連放 5 發收尾，整段約 7～8 秒、約 11 發）。
3. 放完（`WGFireworks.start` 的 `onDone`）**由黑漸變回白**，彩蛋結束。**只在載入時放一次，頁面一直開著不會重播**。

規則與限制：

- 深色模式的使用者不換色、直接放。開了「減少動態效果」就整個不做（連換色也不換）；煙火程式載入失敗就不換色也不放。
- 漸變沿用主題切換的 `theme-switching`（`style.css`，全站顏色淡入淡出，連還蓋著的載入遮罩底色與那四塊色塊一起變），只是把秒數用 CSS 變數 `--theme-fade`（預設 `.3s`）暫時拉長成 1.2 秒；漸變完把 class 與變數拿掉。
- **放煙火期間使用者手動切過主題要尊重**：換回淺色前先確認「現在是深色、而且 `wg_theme` 不是 dark」（`newYearTempDark` 只代表那個深色是我們切的）。因為煙火只會在深色底上放，`newyear-fireworks.js` 的顏色只為深色設計。
- 程式在 `newyear-fireworks.js`（自己寫的，沒用函式庫），**只在期間內才用 `createVendorScriptLoader` 動態載入**，平常不下載；`_headers` 有它的 30 天快取規則，所以**改了內容要把 `script.js` 裡的 `?v=` 加一**。等待載入有上限 `NEWYEAR_LOAD_TIMEOUT_MS`（`withTimeout`），煙火只是裝飾，不能拖住載入遮罩。

**造型**：

- 「圓點煙火」：沒有拖尾的圓點爆開——在畫面上方「啪」一下冒出一小團約 30 顆圓點（直徑約 6 pt），散成一圈、輕微下垂，各點在 1 秒多內**陸續**消失（不是同時淡出）；每發一種顏色（金、橘、紫、銀藍），另夾 3～5 顆較亮、壽命較長、往內側留的奶白亮點。
- 在這之上有火箭（帶漸細尾巴的亮點先快後慢衝到定點，0.55～0.8 秒）與三種爆法：圓環（45%）、牡丹（填滿的球、速度從慢到快、帶短拖尾、四成機率內圈換色，35%）、柳枝（金色、慢、壽命長、重力大、長拖尾往下垂，20%），以及最後的收尾連放。想回到純圓點就把 `explode()` 固定走圓環那一支、並讓 `launch()` 的火箭直接略過。
- 畫法：全螢幕透明 `<canvas>`（`z-index:900`，跟下雪一樣在內容之上、彈出視窗〔1000 以上〕之下，`pointer-events:none`）。爆點在畫面高度 10%～38%；粒子有輕微阻力與重力、後段（最後 30% 壽命）淡出；桌機（寬度大於 393）依寬度放大到最多 1.8 倍，手機（寬度 < 600）粒子數少一些。**不用發光濾鏡或加法混色**（單純畫實心圓與線）。`dt` 設 0.05 秒上限，分頁切到背景再回來不會一次補放一大堆。

**測試提示**：

- 本機用假時鐘（覆寫 `performance.now`／`requestAnimationFrame` 手動一格一格推進，`Math.random` 換成固定種子）在特定時間點截圖，才看得清楚一發的過程。
- **內建瀏覽器窗格不在前景時會暫停畫面更新**：rAF 只在截圖等強制出畫面時才跑，整段煙火會拖到 30 秒、`getComputedStyle` 讀到的漸變中間值也不可靠。要看漸變過程請用截圖；要快速驗證邏輯（放完有沒有換回淺色、使用者中途手動切主題會不會被覆蓋、深色使用者不換色）可以把 `requestAnimationFrame` 換成 `setTimeout` 驅動。
- **本機瀏覽器會把 `?v=` 相同的檔案快取 30 天（`_headers`）**：改了 `newyear-fireworks.js` 要連 `script.js` 裡它的 `?v=` 一起加一。

## 過期後可以刪的清單

- **投票日**：`script.js` 的 `VOTE_*`／`voteActive`，與 `style.css` 的 `html.vote` 規則；首頁 `SITE_NOTICE` 的選舉日公告過期會自動消失，也可以一併清掉。
- **聖誕**：`startSnow`／`SNOW_COUNT_*`／`XMAS_*`／`xmasActive`、`vendor/pure-snow.*`、`html.xmas` 標題規則、`.xmas-only`／`.xmas-replaced` 與 `#favColor-xmas-stripe` 色票。
- **跨年煙火**：`script.js` 的 `NEWYEAR_*`／`newYearActive`／`loadNewYearFireworks`／`startNewYearFireworks`（含 `init()` 裡的呼叫）、`newyear-fireworks.js`、`_headers` 的 `/newyear-fireworks.js` 規則、`common.js` 的 `taipeiNowStamp()`（沒有其他地方用）。
- **一定要留**：最愛晶片的 `.fav-xmas-stripe` 與 `--xmas-stripe`，以及彩虹／奶油底色樣式（`.fav-rainbow*`、`.fav-cream*`、`FAV_RAINBOW_CLASSES`、相關 CSS 變數），見 [`favorites-and-theme.md`](favorites-and-theme.md)。
