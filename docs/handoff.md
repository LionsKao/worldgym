# 交接檔（換電腦／換帳號用，每次覆寫、不累加）

> 規則見 CLAUDE.md「兩台電腦與換帳號」：使用者說「準備交接」就更新這份、commit、push；到另一邊 `git pull` 後說「讀交接檔」。接手做完的項目就刪掉；這份只放「現在」的狀態，過程看 `git log`。repo 是公開的，不要寫密鑰。

最後更新：2026-11-23（Windows 電腦）

## 現在的狀態

- 沒有進行中的程式變更。這次交接前剛整理過 md 文件：`CLAUDE.md` 瘦身（功能的完整設計原文逐字搬到 `docs/`）、新增本檔與 `docs/known-decisions.md`；Windows 那台的本機記憶已整理，備份在那台的 `~/.claude/backups/memory-worldgym-2026-11-23/`（只在那台）。
- 全專案 code review 九組已全部跑完並 push。`docs/code-review-plan.md` 與 `CLAUDE.md`「進行中：全專案 code review」那一段**先保留**（使用者 2026-11-20 決定）。

## 待使用者決定／等外部結果

- **Search Console 的 `sitemap.xml` 是否顯示「成功」**：成功後告訴 Claude，就刪 `/sitemap-static.xml`（根目錄靜態檔）與 `functions/_middleware.js` 的 `PUBLIC_CRAWLER_PATHS` 那一項；Search Console 裡那份 `sitemap-static.xml` 由使用者自己移除。這是 code review 唯一還開著的項目，結案後可以一併刪 `docs/code-review-plan.md` 與 CLAUDE.md 那一段（各組「不處理」的清單已併進 `docs/known-decisions.md`，刪檔不會遺失）。

## 近期到期的限時項目（細節與刪除清單在 `docs/easter-eggs.md`）

- 2026-11-28：投票日彩蛋（查詢鈕變圈選印章）與首頁 `SITE_NOTICE` 的選舉日公告；公告過期自動消失，彩蛋過期後可刪。
- 2026-12-21 ~ 12-26：聖誕彩蛋。2026-12-31 00:00 ~ 2027-01-01 02:00：跨年煙火。過期後依 `docs/easter-eggs.md` 的清單刪（最愛晶片的彩虹與紅綠斜紋樣式要留）。

## 還沒在實機驗證的項目

- iPhone 的下載圖片預覽視窗與長按儲存。
- 舊 iPhone／舊 Android 上的 `load-guard.js`。
- 真的 iPhone PWA 上點通知（`sw.js` 的 `navigate()` 行為）。
- iOS 對 `https:` 網址 `VAPID_SUBJECT` 的推播：若有人回報 iOS 收不到提醒，先看這裡。
- 爬蟲失敗通知（`runScheduledScrape`）還沒對真的 Teams 發過。

## 新電腦（MacBook）第一次使用

- 若還沒設定過：clone 後 `hosting/`、`worker/` 各跑一次 `npm install`，手動建立 `worker/.dev.vars`（不在 git 裡），細節見 CLAUDE.md「兩台電腦與換帳號」。`hosting/dev.mjs` 與 `.claude/launch.json` 在 macOS 上沒測過；`worker` 的 `.dev.vars` 從根目錄啟動是否讀得到也沒驗證過。設定好就把這一段刪掉。
