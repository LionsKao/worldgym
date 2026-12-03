# 專案結構與排程

> CLAUDE.md 只留摘要與地雷；這份是現行完整的檔案樹與 cron 時間表。新增、搬動、刪除檔案或改 `worker/wrangler.toml` 的 `[triggers]` 時同步更新。

```
index.html / script.js / style.css   前端：課表查詢頁 + 首頁廣告橫幅 + 首頁公開排行
common.js                            前台與後台共用工具：WORKER_BASE（API 網域，只在這裡宣告一份，script.js／admin.js 不能再宣告同名頂層 const）、
                                     fetchJson、自製下拉、todayIso／日期計算、createLineChart、chartTheme、下拉重新整理等
ga-init.js / theme-init.js / css-async.js / load-guard.js
                                     因 CSP 不允許 inline script 而獨立成檔：GA4 初始化（必須同步載入）、淺色／深色主題初始化（<head> 同步載入，趕在
                                     第一次繪製前）、非阻塞載入 Font Awesome CSS、載入保險（遮罩蓋太久或 script.js 載入失敗時顯示「重新整理」）
voice-search.js                      語音搜尋比對引擎，第一次點麥克風才動態載入
newyear-fireworks.js                 跨年煙火彩蛋，只在期間內動態載入；過期可刪
manifest.json / sw.js / icons/       PWA + Service Worker。`manifest.json` 的 `short_name` 與 `index.html` 的 `apple-mobile-web-app-title`
                                     必須維持四個字「課表查詢」（iPhone 主畫面圖示下面只放得下四個中文）
admin.html / admin.js                後台：登入、報表（Chart.js）、手動重抓與清除孤兒資料
vendor/                              chart.umd.min.js、html2canvas.min.js、pure-snow.*：vendor 進來不吃 CDN
403.html / 404.html / robots.txt / llms.txt / sitemap.xml   sitemap.xml 與 llms.txt 是動態版失敗時的備援靜態檔；403.html 是海外 IP 被擋時的頁面
GA_EVENTS.md                         前端送出的 GA4 事件清單
_headers                             安全標頭與 CSP、Permissions-Policy、CSS／JS／icon 的 30 天快取
functions/_middleware.js             Pages Functions：只放行台灣 IP（爬蟲 UA 例外）、擋掉非網站檔案回 404
functions/index.js、sitemap.xml.js、llms.txt.js、_lib/   分店頁伺服器端注入、動態 sitemap／llms.txt（見 docs/ssr.md）
docs/                                設計說明（見「文件分工」），不公開
hosting/                             只用於本機開發（dev.mjs 啟動 wrangler 靜態伺服器），不是正式部署目標
worker/
  src/index.js                      路由表 ROUTES（限流、後台驗證統一處理）/ CORS / 入口 / cron scheduled()；含 POST /transcribeVoice
  src/crawlers.js                   爬蟲 UA 清單與海外 IP 的唯讀路徑白名單（Pages 的 _middleware.js 也 import）
  src/util.js                       共用小工具：台灣時間（nowTaiwanIso 等）、fnv1aHex、ipLimitKey、推 Teams；functions/ 也會 import
  src/queryClasses.js、scrape.js、branchScan.js、reminders.js、analytics.js   查詢、爬蟲、每月分店掃描、推播提醒、報表合併與每月壓縮
  src/branches-seed.js、branches-excluded.js   分店固定資料；官網有但刻意不收的分店（附理由）與預售分店
  scripts/                          check-branches.mjs、check-versions.mjs、test-voice.mjs（案例 voice-cases.mjs、快照 voice-fixtures.json，devDependency：jsdom）
  schema.sql                        D1 完整 schema（只能對全新資料庫執行）
  migrations/                       針對既有正式資料庫的單張 table migration
```

前端呼叫 `worker` 的 API（`/queryClasses` 等），API 讀寫 D1（`worldgym-schedule`）。`worker/wrangler.toml` 的 `[triggers]` 有五個 cron：`*/5 * * * *` 每 5 分鐘掃描課前推播是否到期；`0 19 * * *`、`0 9 * * *`（台灣時間 03:00/17:00）各自動重抓一次全部分店（需要 Workers Paid，單次執行 subrequest 上限拉到 1000 才跑得完；跑完會檢查結果，**失敗的分店達一半以上、整輪丟例外、或全部合計寫入 0 筆課程**就發 Teams 通知，一天最多兩則，少數幾間失敗不通知——入口是 `scrape.js` 的 `runScheduledScrape`，後台手動重抓不發；爬蟲失敗時 D1 保留舊資料、網站照常運作，所以沒有這則通知就沒人會發現課表在變舊）；`0 20 1 * *`（cron 是 UTC：台灣每月 2 號 04:00）做兩件互不相關的事：把當月以前的報表明細壓縮成月度彙總並刪掉明細，以及另外清掉 `query_access_log` 90 天前的紀錄（90 天只針對這張表）；`0 21 2 * *`（台灣每月 3 號 05:00）跑分店清單掃描。也可以透過 `admin.html` 手動觸發重抓。
