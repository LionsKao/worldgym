# 專案結構與排程

> CLAUDE.md 只留摘要與地雷；這份是現行完整的檔案樹與 cron 時間表。新增、搬動、刪除檔案或改 `worker/wrangler.toml` 的 `[triggers]` 時同步更新。

```
index.html / script.js / style.css   前端：課表查詢頁 + 首頁廣告橫幅 + 首頁公開排行（GA4 初始化已併入 script.js）
fa-icons.css                         本地精簡版 Font Awesome 6.5.2 Free Solid 圖示（75 顆原版 SVG，CSS ::before mask 繪製）
common.js                            前台與後台共用工具：WORKER_BASE（正式站走同源 /api、本機走 workers.dev，只在這裡宣告一份）、
                                     fetchJson、舊瀏覽器備援、openModal、自製下拉、todayIso／日期計算、createLineChart、下拉重新整理等
theme-init.js / css-async.js / load-guard.js
                                     因 CSP 不允許 inline script 而獨立成檔：theme-init.js 在 <head> 同步套用主題並啟用預載樣式表；
                                     css-async.js 供 admin.html 非阻塞載入預載樣式表；load-guard.js 負責載入遮罩保險提示
voice-search.js                      語音搜尋比對引擎，第一次點麥克風才動態載入
newyear-fireworks.js                 跨年煙火彩蛋，只在期間內動態載入；過期可刪
manifest.json / sw.js / icons/       PWA + Service Worker。short_name 與 apple-mobile-web-app-title 必須維持四字「課表查詢」
admin.html / admin.js                後台：登入、報表（Chart.js）、手動重抓與清除孤兒資料
vendor/                              chart.umd.min.js、html2canvas.min.js、pinyin-pro.min.js、pure-snow.*（vendor 進來不吃 CDN）
403.html / 404.html / robots.txt / llms.txt / sitemap.xml   sitemap.xml 與 llms.txt 是動態版失敗時的備援靜態檔；403.html 為海外 IP 擋頁
GA_EVENTS.md                         前端送出的 GA4 事件清單
_headers                             安全標頭與 CSP、Permissions-Policy、CSS／JS／icon 的 30 天快取
wrangler.toml                        Cloudflare Pages（worldgym）Production 綁定：D1（DB）與 Service Binding（API -> worldgym-api）
functions/
  _middleware.js                     Pages Functions：只放行台灣 IP（爬蟲 UA 例外）、擋掉非網站檔案（含 dist/、*.md、*.toml）回 404
  api/[[path]].js                    同源 /api/* 代理：前置 isRequestAllowed，透過 Service Binding API 直連 Worker 並對公開 GET 接 caches.default
  index.js、sitemap.xml.js、llms.txt.js、_lib/   分店頁伺服器端注入、動態 sitemap／llms.txt（見 docs/ssr.md）
docs/                                設計說明（見 CLAUDE.md「文件分工」），不公開
hosting/                             只用於本機開發（dev.mjs 啟動 wrangler 靜態伺服器），不是正式部署目標
worker/
  wrangler.toml                      Worker 綁定（D1、KV、AI、5 組 [[ratelimits]]）、Observability 與五個 cron 排程
  src/index.js                       路由表 ROUTES（原生限流、後台驗證統一處理）/ CORS / 入口 / cron scheduled()；含 POST /transcribeVoice
  src/crawlers.js                    爬蟲 UA 清單與海外 IP 的唯讀路徑白名單（Pages 的 _middleware.js 與 api/[[path]].js 也 import）
  src/util.js                        共用小工具：台灣時間（nowTaiwanIso 等）、fnv1aHex、ipLimitKey、推 Teams；functions/ 也會 import
  src/queryClasses.js、scrape.js、branchScan.js、reminders.js、analytics.js   查詢、爬蟲、每月分店掃描、推播提醒、報表合併與每月壓縮
  src/branches-seed.js、branches-excluded.js   分店固定資料；官網有但刻意不收的分店（附理由）與預售分店
  scripts/                           check-branches.mjs、check-versions.mjs、test-voice.mjs、build-pages.mjs（esbuild 壓縮產出 dist/）
  schema.sql                         D1 完整 schema（只能對全新資料庫執行）
  migrations/                        針對既有正式資料庫的單張 table migration
```

前端正式站經同源 `/api/*`（Service Binding）呼叫 `worker` 的 API，API 讀寫 D1（`worldgym-schedule`）。`worker/wrangler.toml` 的 `[triggers]` 有五個 cron：`*/5 * * * *` 每 5 分鐘掃描課前推播是否到期；`0 19 * * *`、`0 9 * * *`（台灣時間 03:00/17:00）各自動重抓一次全部分店（需 Workers Paid 拉高 subrequest 上限；失敗分店達一半以上、整輪丟例外或寫入 0 筆時由 `runScheduledScrape` 發 Teams 通知，後台手動重抓不發）；`0 20 1 * *`（台灣每月 2 號 04:00）壓縮當月以前的報表明細為月度彙總並清掉 90 天前的 `query_access_log`；`0 21 2 * *`（台灣每月 3 號 05:00）跑分店清單掃描。
