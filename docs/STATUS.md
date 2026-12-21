# 現況

> 只寫「現在」的狀態，每次覆寫、不累加；做完的項目就刪掉，過程看 `git log`。repo 是公開的，不要寫密鑰。

## 現在的狀態

- **正式站（`worldgym.pages.dev` 與 `worldgym-api`）已是最新程式**，含 iPhone／iPad 語音錄音的停止鈕與剩餘時間進度環（錄音上限 6 秒、可隨時提前停止）。其餘現況：
  - 根目錄 `wrangler.toml` 已納入 Pages Production 綁定（D1 `DB`＋Service Binding `API -> worldgym-api`），同源 `/api/*` 代理與 `caches.default` 邊緣快取已實測命中（`X-API-Cache: HIT`）。
  - Worker 每 IP 每分鐘限流已改用 Cloudflare 原生 `[[ratelimits]]` binding（`RL_5`～`RL_60`），已於正式站驗證延遲大幅下降。
  - 前端已上線 esbuild 壓縮版 `dist/`、本地原版 Font Awesome 6.5.2 SVG 圖示表（`fa-icons.css`，已移除 `cdnjs.cloudflare.com`）、`/filterOptions` 與 `/ads` 本機 SWR 快取、老師按需搜尋與分幀展開、`<script defer>` 與 `<main>` 語意標籤。
  - **Pages 與 Worker 的 Git 自動部署都已關閉，push 到 `main` 不會上線**：Pages 在 `worker/` 跑 `npm run build:pages` 後於 repo 根目錄執行 `wrangler pages deploy dist --branch main`；Worker 在 `worker/` 跑 `npm run deploy`（見 `docs/deploy.md`）。

- **通知頁（首頁「⋮」）改版已上線（Pages；Worker 沒動）**：
  - 底部按鈕列全是純圖示（`.icon-row`，順序：留言、複製連結、QR、深色模式、清除記憶、隱私、官網、GitHub），分享區塊與留言區塊已刪；留言改成 `#mailModal` 彈窗，隱私說明加了超連結。
  - 最愛、提醒、語音三份報表在這一頁（老師排行下方，提醒報表併進原本的提醒區塊）；對應的公開端點是 `/publicFavoriteStats`、`/publicReminderStats`、`/publicVoiceStats`（舊的 `/favoriteStats`、`/reminderStats`、`/voiceStats` 已不存在）。
  - 聖誕彩蛋期間：沒選篩選時查詢鈕是麥克風，選了才是聖誕樹。

- **CSS 動畫調整（`docs/animation-audit.md` 的批次 A～D）已上線**（Pages 與 Worker 都已手動部署；Worker 這次只刪掉 `analytics.js` 兩個沒人呼叫的函式，行為無差別）：
  - A：減少動態效果的漏洞（平滑捲動、展開收合、箭頭旋轉、縮放、載入點、下拉更新回彈）逐項降級。
  - B：`style.css` 的 `:root` 新增 `--dur-fast`／`--dur-base`／`--dur-slow`／`--ease`，transition 改用它們；`script.js` 的 `cssDurationMs()` 讀 `--dur-base`，取代載入遮罩與最愛刪除的寫死毫秒。
  - C：桌面語音等化器改 `scaleY`。D：全站按壓回饋（`:active` 縮 .96）、自製下拉淡入淡出、留言成功淡入、移除錄音鈕的 `voice-glow` 光暈。
  - `docs/animation-audit.md` 是暫時的清單檔，確認完（或全部修完）整份刪掉。

## 待維護者決定

- 動畫清單中刻意沒做、建議維持現狀的項目：分店區分區收合動畫、選中膠囊斜紋與最愛彩虹的無限流動是否收斂、結果頁方向性切換（View Transitions）、主題切換改整頁淡化、對話框離場在 Firefox 的備援與縮放。要做的話以 `docs/animation-audit.md` 的編號為準。
- 語音錄音的音量條目前是模擬的起伏（麥克風被靜音時照樣會動）。要改成真的音量得用 `AudioContext`／`AnalyserNode` 接同一條 stream，可能影響 iOS 的音訊 session，要不要做、做的話要在 iPhone 實機驗證（見 `docs/voice-search.md`）。

## 等外部結果

- **Search Console 的 `sitemap.xml` 是否顯示「成功」**：成功後刪 `/sitemap-static.xml`（根目錄靜態檔）與 `functions/_middleware.js` 的 `PUBLIC_CRAWLER_PATHS` 那一項；Search Console 裡那份 `sitemap-static.xml` 由維護者自己移除（見 `docs/ssr.md`）。

## 近期到期的限時項目（細節與刪除清單在 `docs/easter-eggs.md`）

- **2026-12-25 縮課公告**：`script.js` 的 `SITE_NOTICE`（台灣時間 12/25 整天，到期自動消失）。12/26 之後把 `text`、`startDate`、`endDate` 清成空字串（`icon`、`accent` 可留著），`script.js` 版號加一，並一併部署。
- 2026-12-21 ~ 12-26：聖誕彩蛋。2026-12-31 00:00 ~ 2027-01-01 02:00：跨年煙火。過期後依 `docs/easter-eggs.md` 的清單刪（最愛晶片的彩虹與紅綠斜紋樣式要留）。

## 還沒驗證的項目

- **通知頁改版上線後沒在正式站實際操作過**：只驗了版號與 HTML 結構。沒看過的有：三份報表卡片在正式站的樣子（資料來自 `/public*Stats`）、留言視窗在真的瀏覽器裡開關時 `close` 事件的自然觸發（開發分頁收不到 `close` 事件，只手動送事件驗過邏輯）、輸入法（注音）組字中按 Esc 不會關掉視窗（`common.js` 的全站守衛，只用模擬鍵盤事件驗過）、iPhone 上留言視窗的鍵盤與最大高度。
- **12/25 縮課公告**：日期判斷用函式驗過，要等到當天才看得到實際顯示。
- **動畫調整的實際手感**：開發環境只用 `getAnimations()` 與計算樣式驗過時長與屬性（瀏覽器窗格在背景時動畫時間軸不前進），沒親眼看過：按壓縮放 .96 的力道、下拉與留言成功的淡入、對話框與展開收合在換成變數後的觀感、真正開啟系統「減少動態效果」後的各處表現，也沒在 iPhone 實機看過。
- **iPhone 實機：語音錄音的停止鈕與進度環**。只在桌面瀏覽器用假麥克風測過；沒驗證的有：Safari 上進度環是否勻速縮短（用實際圓周而非 `pathLength`）、按停止後立即轉圈圈、各種結束路徑（提前停止、滿 6 秒、切背景、拒絕權限）後狀態列橘點是否熄滅、6 秒上限對一般長度句子夠不夠、錄音檔大小是否仍在 Worker 256KB 內（看後台 `too_large` 次數）。
- 複製修正只在正式站頁面注入同樣樣式測過選取內容，沒有實際貼上、也沒在 Safari／Firefox 測過；螢幕閱讀器（VoiceOver、NVDA）朗讀「8點30分」與列表語意都沒實機驗證。
- iPhone 實機：原生 `<dialog>` modal（下載圖片預覽與長按儲存、定位與通知權限、最愛編輯）、`<meta name="color-scheme">` 在 PWA 的表現、本地 `fa-icons.css`（特別是 Safari 15.x 與深色模式／最愛晶片對齊與 `drop-shadow`）、`html2canvas` 實機截圖。
- iPhone 實機：搜尋框與留言框 16px 不放大頁面、老師放大鏡點了跳出鍵盤、老師分幀展開在非 `calc-size()`（Safari／Firefox）的手感、已選數量徽章位置、自製下拉的 VoiceOver 唸法。
- Safari 15.4 以前與 Chrome 110 以前的備援（`common.js` 相容區塊），只用模擬測過；舊 iPhone／舊 Android 上的 `load-guard.js`。
- 真的 iPhone PWA 上點通知（`sw.js` 的 `navigate()` 行為）；iOS 對 `https:` 網址 `VAPID_SUBJECT` 的推播。
- Worker `[[ratelimits]]` 在正式環境實際打到 429 的行為（尚未實測觸發上限）。
- 爬蟲失敗通知（`runScheduledScrape`）還沒對真的 Teams 發過；提醒 cron 單次上限（`MAX_DISPATCH_PER_RUN`）尚未對正式庫與真實推播跑過。
- 後台存取紀錄表（`admin.js` 數字欄位改 `Number()`）沒有登入後實測。
- `hosting/dev.mjs` 與 `.claude/launch.json` 在 macOS／Linux 上沒測過；從 repo 根目錄啟動 worker 時是否讀得到 `worker/.dev.vars` 也沒驗證過。
