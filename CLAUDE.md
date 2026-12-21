# CLAUDE.md

給 AI 協作者的維護指引：現行設計，以及改動時要小心什麼。文件以繁體中文撰寫。

## 文件分工

`README.md` 是給人看的專案總覽；本檔是維護細節。兩邊重疊的資訊（資料表、API 端點、cron）以 `worker/schema.sql`、`worker/src/index.js` 的 `ROUTES`、`worker/wrangler.toml` 為準；改了行為兩份文件都要檢查。**文件與實際行為矛盾時，先查證（讀程式、查 Dashboard 或 `wrangler deployments list`）再下結論。**

較長的設計放 `docs/`（網站不公開，會被 `_middleware.js` 擋掉），本檔只留摘要與地雷；**改某功能前先讀對應檔案**：

| 檔案 | 內容 |
| --- | --- |
| [`docs/STATUS.md`](docs/STATUS.md) | 現況：待驗證項目、等外部結果、近期到期的限時項目（只寫現在，覆寫不累加） |
| [`docs/known-limitations.md`](docs/known-limitations.md) | 已知限制與刻意行為：code review、健康檢查、外部審查報告先對照，不要當新發現重提 |
| [`docs/deploy.md`](docs/deploy.md) | 部署流程、手動部署、Pages 不該公開的檔案 |
| [`docs/data-pipeline.md`](docs/data-pipeline.md) | D1 資料表、時間戳、爬蟲寫入 |
| [`docs/ssr.md`](docs/ssr.md) | 伺服器端注入、動態 sitemap／llms.txt |
| [`docs/query-api.md`](docs/query-api.md) | `/queryClasses` 防濫用與前端查詢流程 |
| [`docs/admin-and-stats.md`](docs/admin-and-stats.md) | 後台報表、公開排行、公開打點驗證、後台登入 |
| [`docs/access-control.md`](docs/access-control.md) | 台灣 IP 限制與爬蟲例外 |
| [`docs/static-assets-and-csp.md`](docs/static-assets-and-csp.md) | 靜態資源快取版號、安全標頭與 CSP |
| [`docs/reminders.md`](docs/reminders.md) | 課前推播提醒（PWA） |
| [`docs/voice-search.md`](docs/voice-search.md) | 語音搜尋 |
| [`docs/result-page-buttons.md`](docs/result-page-buttons.md) | 結果頁底部按鈕列與下載圖片 |
| [`docs/favorites-and-theme.md`](docs/favorites-and-theme.md) | 我的最愛的編輯、清除記憶、深色模式 |
| [`docs/filter-page-ui.md`](docs/filter-page-ui.md) | 篩選頁：分店區全選與徽章、老師搜尋、hover／iOS 16px／強調色規則、對話框關閉方式、無障礙 |
| [`docs/easter-eggs.md`](docs/easter-eggs.md) | 限時彩蛋與過期後的刪除清單 |
| [`docs/branches.md`](docs/branches.md) | 分店清單與收錄原則 |
| [`docs/architecture.md`](docs/architecture.md) | 完整檔案樹、五個 cron 的時間表 |

## 維護文件的規則

所有 md 只放兩種東西：**現在是怎樣**、**改的時候要小心什麼**。
- **只寫現行行為與地雷，不寫過程**：不寫開發紀錄、討論、試過什麼被推翻什麼、原本怎樣、誰何時決定、測試了幾項，這些在 `git log`（commit 訊息要寫詳細）。不寫日期與是誰決定的；一條規則需要理由時，寫它防止的問題（「不要這樣改，因為會…」）。
- **不寫進度與待辦**：進度看 `git log`。例外：有明確到期的暫時項目（限時彩蛋、診斷檔 `sitemap-static.xml`）要寫明到期條件與過期後的刪除清單；待驗證與等外部結果的事只放 `docs/STATUS.md`。
- **不寫會變的數字**（版號、檔案大小、筆數、使用者人數）：以程式與檢查腳本為準。
- 本檔每次都會整份讀入：功能說明超過約 10 行就放 `docs/<功能>.md`，本檔留摘要、地雷與連結，並在上表補一列。新增或下線功能時同步更新「功能一覽」。
- **專案事實只放 repo（本檔與 `docs/`），不放 AI 工具各自的本機記憶**（不隨 repo 同步）。repo 是公開的，**任何地方都不能寫密鑰**。

## What this is

World Gym 台灣課表查詢網站。純靜態前端 + Cloudflare Worker API + D1，無框架或 bundler；開發直接編輯原始檔，發佈前以 `worker/scripts/build-pages.mjs`（esbuild）壓縮輸出 `dist/`。

- 靜態站（Cloudflare Pages）：https://worldgym.pages.dev
- API（Worker）：https://worldgym-api.lions2100.workers.dev（正式站前端經同源 `/api/*` Service Binding 直連）

## 功能一覽

| 功能 | 主要檔案 | 細節見 |
| --- | --- | --- |
| 課表查詢（分店／課程／老師／星期／時段／教室篩選、結果頁） | `index.html`、`script.js`、`worker/src/queryClasses.js` | `docs/query-api.md` |
| 爬蟲：每天兩次重抓官網課表寫入 D1 | `worker/src/scrape.js`、`worker/wrangler.toml` 的 cron | `docs/architecture.md`、`docs/data-pipeline.md` |
| 分店清單（只收免費團體課）、每月分店掃描通知 Teams | `worker/src/branches-seed.js`、`branches-excluded.js`、`branchScan.js`、`index.html` 的分店 pill | `docs/branches.md` |
| 我的最愛（localStorage、長按編輯）、清除記憶、深色模式 | `script.js`、`theme-init.js`、`style.css` | `docs/favorites-and-theme.md` |
| 結果頁底部按鈕列（愛心、複製、下載圖片） | `script.js`、`vendor/html2canvas.min.js` | `docs/result-page-buttons.md` |
| 語音搜尋（桌面／Android 原生辨識，iOS 錄音上傳 Workers AI） | `script.js`、`voice-search.js`、`/transcribeVoice` | `docs/voice-search.md` |
| 課前推播提醒（PWA） | `sw.js`、`worker/src/reminders.js` | `docs/reminders.md` |
| 縮課日星期標紅（人工維護日期清單） | `script.js` 的 `REDUCED_SCHEDULE_DATES` | 下面「縮課日標記」 |
| 首頁廣告橫幅與臨時公告 | `script.js` 的 `initAdBanner()`、`SITE_NOTICE`、D1 `ads` | `docs/data-pipeline.md` |
| 首頁公開排行與最愛／提醒／語音報表、後台（登入、廣告報表、手動重抓） | `script.js`、`admin.html`、`admin.js`、`worker/src/analytics.js` | `docs/admin-and-stats.md` |
| 台灣 IP 限制與爬蟲例外 | `functions/_middleware.js`、`worker/src/crawlers.js` | `docs/access-control.md` |
| 給爬蟲與 AI 看的內容（分店頁注入、動態 sitemap、llms.txt、JSON-LD） | `functions/`、`functions/_lib/` | `docs/ssr.md` |
| 靜態資源快取與版號、安全標頭與 CSP | `_headers` | `docs/static-assets-and-csp.md` |
| 限時彩蛋：聖誕、跨年煙火 | `script.js`、`style.css`、`newyear-fireworks.js`、`vendor/pure-snow.*` | `docs/easter-eggs.md`（過期整段刪） |

## Commands

```bash
cd hosting && npm install && npm run dev   # 前端 http://localhost:1069
cd worker && npm install && npm run dev    # API（需先建 worker/.dev.vars，見 README「本機開發」）
```
PowerShell 5.1 不支援 `&&`，請分成兩行。兩個開發伺服器也註冊在 `.claude/launch.json`（`worldgym-hosting`、`worldgym-worker`），前提是兩邊都跑過 `npm install`；`hosting/dev.mjs` 把 wrangler 狀態放 `os.tmpdir()` 避免觸發無限重載。`worker/.dev.vars` 與 `.claude/settings.local.json` 只留本機、不進 git。

```bash
cd worker
npx wrangler d1 execute worldgym-schedule --remote --command="SELECT ..."               # 查正式庫
npx wrangler d1 execute worldgym-schedule --remote --file=migrations/xxx.sql --yes      # 套 migration（沒 --yes 不套用）
npm run tail                                                                             # Worker 即時 log
```
wrangler OAuth 過期回 `code: 7403` 時先跑 `npx wrangler whoami` 換發再重試。

**檢查與建置腳本**（檢查腳本只讀檔，有錯 exit 1）：
```bash
cd worker && npm run check:branches -- --base=origin/main   # 改分店後必跑
cd worker && npm run check:versions -- --base=origin/main   # 改 CSS／JS／icon 後必跑
cd worker && npm run test:voice                             # 改語音比對／別名表／分店 pill 後跑
cd worker && npm run build:pages                            # 發佈 Pages 前壓縮靜態檔至 dist/
```
- `check:branches`：分店資料散在 `branches-seed.js`（唯一來源）、`script.js` 的 `BRANCH_SLUG_ORDER`、`index.html` 的分店 pill、備援用的靜態 `sitemap.xml`；**加 `--base` 才會驗證 seed 順序「只能往後附加」**（順序一變，舊的短代碼分享網址就指到別間分店）。本站只收「不用付費的團體課」，官網有但沒收的分店記在 `branches-excluded.js` 的 `EXCLUDED_BRANCHES`；同一個 slug 不能同時在 seed 與排除清單。收到 Teams「疑似新分店」通知的處理流程見 `docs/branches.md`。
- `check:versions`：CSS／JS／icon 快取 30 天，全靠 `?v=` 版號換新（人工維護）；**加 `--base` 才會抓「檔案內容改了、版號沒加」**，這是最容易漏、一漏使用者最久一個月看到舊檔的錯誤。見 `docs/static-assets-and-csp.md`。
- `test:voice`：案例在 `worker/scripts/voice-cases.mjs`，`npm run test:voice -- --say="句子"` 可直接看一句話的比對結果。見 `docs/voice-search.md`。

### Deploy
**Worker 與 Pages 的 Git 自動部署目前都已關閉，push 到 `main` 不會上線**：Worker 手動 `cd worker && npm run deploy`；Pages 改在 repo 根目錄先建置壓縮版 `dist/` 再手動 `wrangler pages deploy dist --branch main`（會讀取根目錄 `wrangler.toml` 的 Production 綁定 `DB` 與 `API`）。完整說明見 [`docs/deploy.md`](docs/deploy.md)，地雷：
- Worker 部署**不會**跑 D1 migration：改了 schema 要先 `d1 execute --remote --file=` 套 migration（或確保新舊程式相容）。
- 手動 `wrangler pages deploy` 發布的是當下工作目錄，一定要在 repo **根目錄**執行（不要在 `hosting/` 下跑，否則找不到 `functions/`），部署前確認 `git status` 乾淨；`hosting/wrangler.jsonc` 對應的 `worldgym-web` Worker 已刪除，不要部署到它。
- Pages 不套用 `.assetsignore`：非網站檔案（`worker/`、`hosting/`、`docs/`、`dist/`、`*.md`、`*.toml`、點開頭檔）靠 `functions/_middleware.js` 的 `isBlockedPath()` 回 404 擋掉。

## Architecture

前端是 `index.html`／`script.js`／`style.css`／`fa-icons.css` 加共用的 `common.js`；後台是 `admin.html`／`admin.js`；`worker/` 是 API、爬蟲與 cron（D1 `worldgym-schedule`）；`functions/` 是 Pages Functions（台灣 IP 限制、同源 `/api/*` 代理與邊緣快取、SSR）；`hosting/` 只給本機開發。**完整檔案樹與五個 cron 見 [`docs/architecture.md`](docs/architecture.md)**。地雷：
- **`WORKER_BASE` 只在 `common.js` 宣告一份**（正式站走同源 `/api`，本機與預覽站直連 `workers.dev`），`script.js`／`admin.js` 不能再宣告同名頂層 const。
- `theme-init.js`、`css-async.js`、`load-guard.js` 是因 CSP 不允許 inline script 而獨立成檔：`theme-init.js` 須在 `<head>` 同步載入（套用深色主題與啟用預載樣式表），`css-async.js` 僅給 `admin.html` 用；GA4 初始化已併入 `script.js`。
- `manifest.json` 的 `short_name` 與 `index.html` 的 `apple-mobile-web-app-title` **必須維持四個字「課表查詢」**。
- `sitemap.xml`、`llms.txt` 靜態檔是動態版失敗時的備援，要留著。
- **爬蟲每天跑兩次，失敗分店達一半以上、整輪丟例外、或合計寫入 0 筆才發 Teams 通知**（入口 `runScheduledScrape`，後台手動重抓不發）；失敗時 D1 保留舊資料。

### D1 資料表（完整定義見 worker/schema.sql）

設計在 [`docs/data-pipeline.md`](docs/data-pipeline.md)，**改 `schema.sql`、`scrape.js`、`analytics.js` 或任何碰 D1 事件表的查詢前先讀**。地雷：
- **`branches` 是只寫不讀的殘留表**：分店清單的唯一來源是 `branches-seed.js`，不要新增讀它的程式。
- **時間戳一律用台灣時間（`+08:00`），不是 UTC**：用 `worker/src/util.js` 的 `nowTaiwanIso()` 等函式（前端用 `common.js` 的 `todayIso()`），不要自己算 `Date.now() + 8 * 3600 * 1000`，也不要用 `new Date().toISOString()`。
- **爬蟲寫入 `classes`：先 upsert 這一輪全部的列、最後一批清掉這間分店 `scrapedAt` 比這一輪舊的列**，不是先整間刪光再寫；同一間分店同一輪共用同一個 `scrapedAt`；用 `ON CONFLICT(id) DO UPDATE SET`，不要改回 `INSERT OR REPLACE`。
- **官網課表 API 出錯時 HTTP 狀態仍是 200**（`status:false`、有 `exception`）：必須當成失敗丟錯，不能當空陣列（否則官網一出錯就清空整間分店）；對官網的請求一律帶逾時 `OFFICIAL_SITE_TIMEOUT_MS`。
- **事件表（`*_events`）只保留當月**，每月 cron 壓縮進 `*_monthly`。改動會碰這些表的查詢前先用 `EXPLAIN QUERY PLAN` 確認索引，索引只留真的用到的；**每月壓縮每個月份是一個 `db.batch()`，用 `INSERT ... SELECT` 現算並在同一批刪明細，不要改成先 SELECT 回 JS 再 INSERT**（兩輪同時跑會把月度總數蓋成 0）。
- **`schema.sql` 只能對全新資料庫執行**；既有正式庫要在 `worker/migrations/` 新增檔案，用 `wrangler d1 execute --remote --file=` 執行。
- **`ads`**：橫幅 `#adBanner` 在 `index.html` 預設 `hidden`，不要改回顯示。臨時公告是 `script.js` 的 `SITE_NOTICE`（`text`、`startDate`、`endDate`），優先於廣告；發新公告就改它並把 `script.js` 版號加一，不走 `ads` 資料表、不需要 migration。公告文字別超過約 48 字（手機 375px 寬會被 `-webkit-line-clamp:3` 截掉），也不要替分店宣布停課（本站非官方，一律請大家看官網公告）。

### 其他子系統摘要（細節在對應 docs，改前先讀）

- **推播提醒**（`docs/reminders.md`）：登記時間 30/60/90 的白名單在前端 `REMIND_MINUTES_OPTIONS`、`index.html` 的 `remindLead` radio、後端 `reminders.js` 三處要一致；**cron 發送只看 `remindAt`**，單次最多 800 筆（`MAX_DISPATCH_PER_RUN`，不要拿掉 `LIMIT`）；`dispatchDueReminders` 處理完每 20 筆就刪一次，**不要改回整輪送完才刪**（被平台砍掉時會重送）；前端取消與讀清單一定要檢查 `res.ok`。
- **台灣 IP 限制與爬蟲例外**（`docs/access-control.md`）：Pages 與 Worker 都只放行台灣 IP（`cf.country` 沒值如本機一律放行），已知爬蟲 UA 例外。**`CRAWLER_UA_PATTERN` 只有一份（`worker/src/crawlers.js`）**；UA 只決定放不放行，**不可依 UA 回傳不同內容（cloaking）**；**`index.html` 的 `google-site-verification` meta 不能刪**（Search Console 擁有權），且 `Google-Site-Verification` UA 要留在 `CRAWLER_UA_PATTERN`。
- **伺服器端注入（SSR）**（`docs/ssr.md`）：只處理單一分店＋`room=1` 的 `/`，其餘 `context.next()`；任何失敗（D1 逾時、查不到、超過 250 筆）退回原頁，不回錯誤頁；動態 sitemap／llms.txt 失敗退回根目錄靜態檔，**靜態檔要留著**。給爬蟲的分店網址一律用 slug（`branchPageUrl()`），短代碼只留給分享網址（**短代碼＝`branches-seed.js` 陣列位置，與 `BRANCH_SLUG_ORDER` 一致、只能往後附加**）。JSON-LD **刻意只用 WebSite＋WebPage**，不輸出地址、電話、評分、Event。**暫時的診斷檔 `/sitemap-static.xml`**：維護者確認 Search Console 的 `sitemap.xml` 顯示「成功」後，連同 `_middleware.js` 的 `PUBLIC_CRAWLER_PATHS` 那一項刪掉。
- **`/queryClasses` 防濫用**（`docs/query-api.md`）：每 IP 每分鐘限流優先走 Workers 原生 `[[ratelimits]]` binding（缺 binding 退回 KV），限流與登入鎖定一律用 `ipKey`（IPv6 取 /64）；新增篩選條件要算進 `D1_PARAM_SAFETY_LIMIT`；比對白名單用 `Object.hasOwn`；前端結果快取只存記憶體、TTL 不延長；`init()` 蓋著遮罩時每步都要有逾時上限；回 JSON 錯誤的端點用 `fetchJson`。
- **後台與公開打點**（`docs/admin-and-stats.md`）：新增端點只要在 `ROUTES` 加一列（`limit`、後台端點加 `admin: true`、要 token 加 `queryToken: true`）；公開排行用 `cachedStats()` 快取 5 分鐘，別繞過；**公開打點端點要驗證內容**（分店名在 seed、老師與課程名在 `meta_filter_options`、`clientId` 是 UUID、`resultCount` 上限 1200、JSON body 上限 32KB）。
- **後台登入**：密碼是 `MANUAL_SCRAPE_TOKEN`，換發 7 天 session token。**登入失敗鎖定是非原子的 KV 讀後寫（已知限制），所以 `MANUAL_SCRAPE_TOKEN` 必須維持長的隨機字串**；只有 `/verifyAdminToken` 明確回 401／403 才清掉存在 `localStorage` 的 session。
- **靜態資源快取**（`docs/static-assets-and-csp.md`）：CSS／JS／icon（含本地原版 FA 6.5.2 SVG `fa-icons.css`）走 `_headers` 快取 30 天，**所有引用處都帶 `?v=`，內容改了就一定要加一**（`style.css` 四頁同版號、`fa-icons.css` 三頁同版號、`common.js` 兩頁同版號；動態載入腳本亦同）；改完跑 `check:versions`。`sw.js`、HTML、`manifest.json` 不長快取。
- **安全標頭與 CSP**（同上）：`script-src` 不含 `'unsafe-inline'`，頁面不能寫 inline `<script>` 或 `onclick=`（靜默失效），需要時放外部檔；**新增任何外部來源（CDN、字型、分析、API 網域）都要同步改 CSP**；`Permissions-Policy` 的 `microphone=(self)` 只給首頁，`/admin`、`/admin.html`、`/403`、`/404` 要用 `! Permissions-Policy` 拔掉繼承值（Pages 的 `_headers` 是所有符合的規則一起套用，不是精確路徑蓋掉籠統路徑）。

### 縮課日標記
國定假日（含補假）當天分店改用假日課表，官方資料沒有任何假日欄位。`script.js` 的 `REDUCED_SCHEDULE_DATES` 是**人工維護的日期清單**，**只看日期**：結果列裡日期在清單內的課（所有分店、所有課）把「週一」這類星期兩字變紅（`.result-reduced-weekday`，用 `--coral`；只改顏色）。**刻意不加「開課時間是整點或 30 分」的條件**：假日課表仍有些課在 :10／:20／:40／:50 開始，會漏標。**每有新的補假就要手動加**；連假裡的週六日若也縮課要一起列；一般週末本來就是假日課表，不要整批列。資料庫只存今天起 8 天內的完整課表，第 8～14 天只有代課，所以 8 天外的假日看不到完整情況。

### 前端功能地雷（細節見各 docs）
- **介面風格（極簡少字、圖示優先）**：全站採極簡圖示語言，能用圖示表達（如篩選區塊標籤、對話框標題 `♥+`／`♥✎`、底部操作鈕）就**不額外加文字標題、副標、說明句或會撐大版面的輔助摘要**；純圖示控制項以 `aria-label`／`title` 補足無障礙。
- **我的最愛**（`docs/favorites-and-theme.md`）：只存 localStorage `wg_favorites`，**沒有 id、用陣列位置辨識**；編輯入口是長按晶片（短按是套用並查詢）；編輯與刪除只送 GA、不打 `/trackFavorite`。**最愛晶片的彩虹／奶油底色與紅綠斜紋樣式（`.fav-rainbow*`、`.fav-cream*`、`.fav-xmas-stripe`、`FAV_RAINBOW_CLASSES`、相關 CSS 變數）要永久保留**，不然已存成那些顏色的最愛會失去底色。沒有最愛時整張「我的最愛」卡用獨立 class `fav-none` 隱藏，**不碰 `hidden`**。
- **清除記憶**分兩顆按鈕：只清 `FILTER_MEMORY_KEYS` 列的 key，或只清 `wg_favorites`；**不要 `localStorage.clear()`**（`wg_client_id`、`wg_theme` 要保留）；新增「篩選記憶」類 key 要加進 `FILTER_MEMORY_KEYS`。
- **深色模式**：預設淺色、不跟隨系統，偏好存 `wg_theme=dark`。`--navy` 同時當底色與文字色，所以文字與邊框用 `--navy-ink`。**新增寫死的顏色（hex、rgba）要回頭看深色長怎樣；Chart.js 顏色用 `() => chartTheme().xxx`；`#loadingOverlay` 底色必須是 `var(--paper,#fff)`**。`<meta name="color-scheme">` 由 `theme-init.js` 的 `MutationObserver` 跟著 `data-theme` 同步（預設 `light`），改主題的地方不用各自處理 meta。
- **結果頁底部按鈕列**（`docs/result-page-buttons.md`）：愛心 `#addFavoriteBtn`、返回、複製鈕 `#copyMenuBtn`。愛心變灰要用 `.gray-btn`＋`aria-disabled`，**不是 `disabled`**（才按得下去、顯示提示）；GA 事件 `copy_results`、`share_url` 名稱不能改；**下載圖片**用 html2canvas，不想出現在圖裡的元素加 `data-export-exclude`，不要在函式裡逐一列舉；iOS 的 `<a download>` 不會存檔、頁面上任何 `loading="lazy"` 圖片會讓 html2canvas 在 Safari 卡死，要實機 iPhone 驗證。
- **篩選頁介面**（`docs/filter-page-ui.md`，改分店區、老師搜尋、顏色、hover 前先讀）：「xx全選」鈕在各地區裡（桃園、新竹刻意沒有）；已選數量徽章**必須 `position:absolute`**，佔寬度會讓整排膠囊位移、連點兩下點歪；`updateZoneCounts()` 掛在 `updateSubmitState()`，改勾選的路徑要經過它；老師搜尋收合一律清空並觸發 `input`；**所有 `:hover` 包在 `@media (hover:hover)`**；iOS 輸入框一律 16px；選中膠囊用 `--accent-on`；**字型維持 `"Nunito", sans-serif`，不要加明確中文字型**（字重會變輕）。
- **對話框取消一律是右上角 ×，底部不放取消鈕**（專案決定）。**Modal 一律是原生 `<dialog class="modal-overlay">`**：開用 `openModal(dialog)`、關用 `dialog.close()`（`common.js`），**不要用 `hidden` class**。`showModal()` 會讓 dialog 以外的一切 inert 並蓋在上面，所以 modal 外面的元素點不到（後台登入框的返回鈕因此放在 dialog 裡）。關閉時要清暫存狀態的 modal 用 `onModalCancel` 接 Esc／返回手勢；後台登入框是關卡，攔下 `cancel` 並在關閉後再開回來。
- **舊瀏覽器備援集中在 `common.js` 最前面的相容區塊**（`toSorted`、`Promise.withResolvers`、`<dialog>`）：新用的 API 若還不是 Baseline widely available，備援加在那裡，不要散在各處。
- **課程／老師展開區塊（`.collapsible`）有兩條路**：支援 `calc-size()`（Chrome／Edge 129+）由 CSS 直接做高度動畫；其他瀏覽器走 inline `max-height` 快照（`setSectionExpanded`）。`style.css` 的 `@supports` 條件與 `script.js` 的 `COLLAPSIBLE_USES_CSS_SIZE` 必須是同一個式子；`#courseWrap` 的 id 優先權比 `.collapsible.expanded` 高，兩條路都要另外寫 `#courseWrap.expanded`。
- **語音搜尋**（`docs/voice-search.md`，改前先讀；對所有人開放、沒有開關）：篩選頁**完全沒勾選任何篩選**時查詢鈕變麥克風，比對出條件後**沒有確認畫面**，直接勾選並送出。**`#filterForm` 的文字輸入按 Enter 會觸發表單送出（沒勾篩選時等於按下麥克風）**，所以搜尋老師框在 `micEligible()` 時攔下 Enter；表單新增任何文字輸入都要照辦。**SpeechRecognition 有三條硬規定**（點擊到 `start()` 之間不能有 `await`、拿到結果的 session 不要手動 `abort()`／`stop()`、收尾先 `detachRecognitionHandlers()`）與**每個等待都要有上限**，細節在 docs。`starting` 起就鎖住會改篩選的控制項（新增這類控制項要加進 `setVoiceRecordingLock`）。iOS／iPadOS 改錄音上傳 `POST /transcribeVoice`（音檔不寫 D1／KV、不進 log，限制不要放寬）；`index.html` 的 `#privacyModal` 有「語音會離開使用者裝置」的揭露，**改變音檔處理方式要同步改這句**。
- **限時彩蛋**（`docs/easter-eggs.md`，**改彩蛋或過期後要刪之前先讀**）：聖誕節（12/21～12/26）、跨年煙火（12/31 00:00～1/1 02:00）。日期用台灣時間判斷、過期自動不再出現，網址加參數（`?xmas=1`、`?snow=1`、`?newyear=1`）可在期間外預覽。煙火載入有上限 `NEWYEAR_LOAD_TIMEOUT_MS`，不能拖住載入遮罩。**過期後整段刪，唯一要留的是最愛晶片的彩虹底色與紅綠斜紋樣式。**

網站沒有帳號系統：「幾個人」的統計靠前端 `localStorage` 的匿名 `wg_client_id`，後端 `COUNT(DISTINCT clientId)` 估算，不對應真實身分。

## Secrets

`worker/.dev.vars`（gitignore）本機開發用，需要 `MANUAL_SCRAPE_TOKEN` / `QUERY_TOKEN_SECRET` / `VAPID_PRIVATE_KEY`，`TEAMS_WEBHOOK_URL` 與 `ADMIN_SESSION_SECRET` 選填。正式環境五個 secret 都用 `npx wrangler secret put <名稱>` 設定；`QUERY_TOKEN_SECRET` 沒設會讓 `/queryClasses` 變 500，`TEAMS_WEBHOOK_URL` 沒設則留言端點回 503、月度掃描與爬蟲失敗通知靜默略過。secret 是 Worker 的執行期設定，重新部署不會洗掉；wrangler 讀不出 secret 的值，只能覆寫。

`ADMIN_SESSION_SECRET`（選填但建議設，至少 32 字元隨機字串）：後台 session token 的簽章金鑰。沒設或不足 32 字元就退回從 `MANUAL_SCRAPE_TOKEN` 做無鹽 SHA-256 衍生的金鑰，session token 一旦外洩，攻擊者能離線猜登入密碼。**設定或更換它會讓目前所有後台登入失效**（要重新輸入密碼）。
