# 現況

> 只寫「現在」的狀態，每次覆寫、不累加；做完的項目就刪掉，過程看 `git log`。repo 是公開的，不要寫密鑰。

## 現在的狀態

- 沒有進行中的程式變更。

## 等外部結果

- **Search Console 的 `sitemap.xml` 是否顯示「成功」**：成功後刪 `/sitemap-static.xml`（根目錄靜態檔）與 `functions/_middleware.js` 的 `PUBLIC_CRAWLER_PATHS` 那一項；Search Console 裡那份 `sitemap-static.xml` 由維護者自己移除（見 `docs/ssr.md`）。

## 近期到期的限時項目（細節與刪除清單在 `docs/easter-eggs.md`）

- 2026-11-28：投票日彩蛋（查詢鈕變圈選印章）與首頁 `SITE_NOTICE` 的選舉日公告；公告過期自動消失，彩蛋過期後可刪。
- 2026-12-21 ~ 12-26：聖誕彩蛋。2026-12-31 00:00 ~ 2027-01-01 02:00：跨年煙火。過期後依 `docs/easter-eggs.md` 的清單刪（最愛晶片的彩虹與紅綠斜紋樣式要留）。

## 還沒驗證的項目

- iPhone 的下載圖片預覽視窗與長按儲存。
- 舊 iPhone／舊 Android 上的 `load-guard.js`。
- 真的 iPhone PWA 上點通知（`sw.js` 的 `navigate()` 行為）。
- iOS 對 `https:` 網址 `VAPID_SUBJECT` 的推播：若有人回報 iOS 收不到提醒，先看這裡。
- 爬蟲失敗通知（`runScheduledScrape`）還沒對真的 Teams 發過。
- `hosting/dev.mjs` 與 `.claude/launch.json` 在 macOS／Linux 上沒測過；從 repo 根目錄啟動 worker 時是否讀得到 `worker/.dev.vars` 也沒驗證過。
