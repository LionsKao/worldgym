# 現況

> 只寫「現在」的狀態，每次覆寫、不累加；做完的項目就刪掉，過程看 `git log`。repo 是公開的，不要寫密鑰。

## 現在的狀態

- 前端 modal 全部改成原生 `<dialog>`、課程／老師展開區塊加了 `calc-size()` 路徑、舊瀏覽器備援集中在 `common.js`：本機（Chrome）驗證過，實機與舊瀏覽器沒驗證（見下）。

- 篩選頁介面調整（分店區全選與徽章、老師放大鏡搜尋、hover 與強調色變數、對話框只留右上角 ×、自製下拉的 ARIA 與鍵盤；細節 `docs/filter-page-ui.md`）：本機 Chrome 驗證過，尚未上線，iPhone 實機沒驗證。

- 全專案安全檢查已跑完，修補（API 回應 `nosniff`、前端輸出跳脫、提醒 cron 單次上限、依賴更新）尚未上線驗證。

## 等外部結果

- **Search Console 的 `sitemap.xml` 是否顯示「成功」**：成功後刪 `/sitemap-static.xml`（根目錄靜態檔）與 `functions/_middleware.js` 的 `PUBLIC_CRAWLER_PATHS` 那一項；Search Console 裡那份 `sitemap-static.xml` 由維護者自己移除（見 `docs/ssr.md`）。

## 近期到期的限時項目（細節與刪除清單在 `docs/easter-eggs.md`）

- 2026-12-21 ~ 12-26：聖誕彩蛋。2026-12-31 00:00 ~ 2027-01-01 02:00：跨年煙火。過期後依 `docs/easter-eggs.md` 的清單刪（最愛晶片的彩虹與紅綠斜紋樣式要留）。

## 還沒驗證的項目

- iPhone 實機：原生 `<dialog>` 的 modal（下載圖片預覽與長按儲存、定位與通知權限視窗、最愛編輯）、`<meta name="color-scheme">` 在 PWA 的表現。
- iPhone 實機：搜尋框與留言框 16px 後點進去不放大頁面、老師放大鏡點了鍵盤有跳出、已選數量徽章位置、自製下拉的螢幕閱讀器唸法（VoiceOver）。
- Chrome 上 `.collapsible` 的 `calc-size()` 展開動畫的實際流暢度（本機測試時分頁在背景，動畫沒有跑，只驗證了起訖高度）。
- Safari 15.4 以前與 Chrome 110 以前的備援（`common.js` 相容區塊），只用模擬測過。
- 舊 iPhone／舊 Android 上的 `load-guard.js`。
- 真的 iPhone PWA 上點通知（`sw.js` 的 `navigate()` 行為）。
- iOS 對 `https:` 網址 `VAPID_SUBJECT` 的推播：若有人回報 iOS 收不到提醒，先看這裡。
- 爬蟲失敗通知（`runScheduledScrape`）還沒對真的 Teams 發過。
- 提醒 cron 單次上限（`MAX_DISPATCH_PER_RUN`，`docs/reminders.md`）只做過語法與打包檢查，還沒對真的資料庫與推播跑過。
- 後台存取紀錄表（`admin.js` 數字欄位改 `Number()`）沒有登入後實測。
- `hosting/dev.mjs` 與 `.claude/launch.json` 在 macOS／Linux 上沒測過；從 repo 根目錄啟動 worker 時是否讀得到 `worker/.dev.vars` 也沒驗證過。
