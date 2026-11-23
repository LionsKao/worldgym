# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 語言

回覆一律使用繁體中文。

## 文件分工

`README.md` 是給人看的專案總覽；本檔是給 AI 協作者的維護細節（為什麼這樣設計、改動時要小心什麼）。兩邊重疊的資訊（資料表、API 端點、cron）以 `worker/schema.sql`、`worker/src/index.js` 的 `ROUTES`、`worker/wrangler.toml` 為準；改了行為就兩份文件都要檢查。**發現文件與實際行為矛盾時，先查證（讀程式、查 Dashboard 或 `wrangler deployments list`）再下結論，不要直接相信文件**——這份文件就曾經寫錯「Worker 沒有接 Git 自動部署」。較長的功能設計紀錄（為什麼這樣做、實機量到的數字、被推翻的做法）放在 `docs/`（網站不公開，會被 `_middleware.js` 擋掉），本檔只留現行設計與改動時的地雷；**要改該功能之前先讀對應的檔案**：[`docs/voice-search.md`](docs/voice-search.md)（語音搜尋）、[`docs/result-page-buttons.md`](docs/result-page-buttons.md)（結果頁底部按鈕列與下載圖片）、[`docs/favorites-and-theme.md`](docs/favorites-and-theme.md)（最愛的編輯、清除記憶、深色模式）、[`docs/easter-eggs.md`](docs/easter-eggs.md)（限時彩蛋與過期清單）、[`docs/query-api.md`](docs/query-api.md)（`/queryClasses` 防濫用與前端查詢流程）、[`docs/data-pipeline.md`](docs/data-pipeline.md)（D1 資料表、時間戳、爬蟲寫入）、[`docs/ssr.md`](docs/ssr.md)（伺服器端注入、動態 sitemap／llms.txt）、[`docs/admin-and-stats.md`](docs/admin-and-stats.md)（後台報表、公開排行、後台登入）、[`docs/branches.md`](docs/branches.md)（分店清單與收錄原則）。另有 [`docs/known-decisions.md`](docs/known-decisions.md)（已知且刻意不修的項目）與 [`docs/handoff.md`](docs/handoff.md)（換電腦／換帳號的交接檔），見下面「兩台電腦與換帳號」。

## 維護這份文件的規則

本檔只放兩種東西：**現在是怎樣**、**改的時候要小心什麼**。做完功能、修完問題之後更新本檔時：
- **只寫現行行為與地雷，不寫過程**：試過什麼、被推翻什麼、哪天誰說了什麼，這些在 `git log`（commit 訊息要寫詳細）。日期與使用者的決定，只有在解釋「為什麼這樣」需要時才留一句。
- **不寫進度與待辦**（做到哪、還沒做什麼）：會馬上過期，要找進度看 `git log`。例外有兩種：有明確到期的暫時項目（限時彩蛋、臨時診斷檔 `sitemap-static.xml`）要寫明到期條件與過期後的刪除清單；換電腦／換帳號的交接狀態只放 `docs/handoff.md`（見「兩台電腦與換帳號」）。
- **不寫會變的數字**（版號、檔案大小、筆數）：以程式與檢查腳本為準。
- **某個功能的說明超過約 10 行，就把完整設計搬到 `docs/<功能>.md`**，本檔留摘要、地雷與連結；搬的時候原文逐字搬、不改寫，並在上面「文件分工」補一個連結。
- **新增或下線功能時，同步更新下面的「功能一覽」。**

## 兩台電腦與換帳號

使用者會在兩台電腦（Windows、macOS）與兩個 Claude 帳號之間切換（用量用完時換帳號），所以：
- **專案事實只放 repo（本檔與 `docs/`），不要放在 Claude 的自動記憶**：記憶存在各台電腦自己的 `~/.claude/projects/…/memory/`，不同步，換電腦就沒有。repo 是公開的，**任何地方都不能寫密鑰**；不適合公開的私人內容才放記憶。
- **換帳號、換電腦前**：使用者說「準備交接」，就更新 [`docs/handoff.md`](docs/handoff.md)（做到哪、未 commit 的檔案、下一步、待使用者決定），commit 並 push；到另一邊 `git pull` 後說「讀交接檔」。交接檔每次**覆寫**、不累加，接手做完的項目就刪掉。push 到 `main` 會同時部署 Pages 與 Worker，但只改 `docs/` 時線上內容不變。
- **「已知且刻意不修」的清單在 [`docs/known-decisions.md`](docs/known-decisions.md)**：做 code review、健康檢查、或收到外部審查報告時先對照它，不要當新發現重提。
- **新電腦第一次設定**：clone 後 `hosting/`、`worker/` 各跑一次 `npm install`；`worker/.dev.vars` 不在 git 裡，要手動建立（欄位見 README「本機開發」，密鑰值從原本的電腦或 Cloudflare 帶過去）；`.claude/settings.local.json` 也只在本機。macOS 的 shell 可以直接用本檔的 `cd a && b` 寫法，下面 PowerShell 的提醒只適用 Windows。
- **用量吃緊時**：本檔每個 session 都會整份讀入，所以不要把功能細節加回來；一個功能的說明超過約 10 行就放 `docs/`。

## What this is

World Gym 台灣課表查詢網站。純靜態前端 + Cloudflare Worker API + D1 資料庫，沒有 build step、沒有前端框架、沒有 bundler。`script.js`/`admin.js`/`style.css` 都是直接編輯後部署的原始檔。

- Hosting (static site, Cloudflare Pages): https://worldgym.pages.dev
- API (Worker): https://worldgym-api.lions2100.workers.dev

## 功能一覽

新 session 先看這張表，就知道網站有哪些功能、改某個功能該去哪看。這裡只列「有什麼、在哪」，不記進度；新增或下線功能時要同步更新（見上面的維護規則）。

| 功能 | 主要檔案 | 細節見 |
| --- | --- | --- |
| 課表查詢（分店／課程／老師／星期／時段／教室篩選、結果頁） | `index.html`、`script.js`、`worker/src/queryClasses.js` | 「/queryClasses 防濫用」 |
| 爬蟲：每天兩次重抓官網課表寫入 D1 | `worker/src/scrape.js`、`worker/wrangler.toml` 的 cron | 「Architecture」最後一段、「D1 資料表」 |
| 分店清單（只收免費團體課） | `worker/src/branches-seed.js`、`branches-excluded.js`、`index.html` 的分店 pill | Commands 的 `check:branches` 與「本站只收…」 |
| 每月分店掃描（官網出現新分店時通知 Teams） | `worker/src/branchScan.js` | 同上 |
| 我的最愛（localStorage、長按編輯） | `script.js` | 「我的最愛的編輯」 |
| 結果頁底部按鈕列（愛心、複製文字／連結、下載圖片） | `script.js`、`vendor/html2canvas.min.js` | 「結果頁底部按鈕列」→ `docs/result-page-buttons.md` |
| 語音搜尋（桌面／Android 原生辨識，iOS 錄音上傳 Workers AI） | `script.js`、`voice-search.js`、`worker/src/index.js` 的 `/transcribeVoice` | 「語音搜尋」→ `docs/voice-search.md` |
| 課前推播提醒（PWA） | `sw.js`、`worker/src/reminders.js` | 「推播提醒 (PWA)」 |
| 縮課日星期標紅（人工維護日期清單） | `script.js` 的 `REDUCED_SCHEDULE_DATES` | 「縮課日標記」 |
| 深色模式 | `theme-init.js`、`style.css`、`common.js` | 「深色模式」 |
| 清除記憶（篩選記憶／我的最愛） | `script.js` | 「清除記憶分兩顆按鈕」 |
| 首頁廣告橫幅與臨時公告 | `script.js` 的 `initAdBanner()`、`SITE_NOTICE`、D1 `ads` | 「D1 資料表」的 `ads` 列 |
| 首頁公開排行與查詢趨勢 | `script.js`、`worker/src/index.js`、`worker/src/analytics.js` | 「後台報表 / 首頁公開排行」 |
| 後台（登入、報表、手動重抓、語音面板） | `admin.html`、`admin.js` | 「後台報表 / 首頁公開排行」、「後台登入」 |
| 台灣 IP 限制與爬蟲例外 | `functions/_middleware.js`、`worker/src/crawlers.js` | 「台灣 IP 限制與爬蟲例外」 |
| 給爬蟲與 AI 看的內容（分店頁伺服器端注入、動態 sitemap、llms.txt、JSON-LD） | `functions/`、`functions/_lib/` | 「伺服器端注入課表（SSR）」 |
| 靜態資源快取與版號、安全標頭與 CSP | `_headers` | 「靜態資源快取」、「安全標頭與 CSP」 |
| 限時彩蛋：投票日印章（2026-11-28）、聖誕（12/21～12/26）、跨年煙火（12/31 00:00～1/1 02:00） | `script.js`、`style.css`、`newyear-fireworks.js`、`vendor/pure-snow.*` | 各「彩蛋：…」段落與其「過期後可刪」清單；過期整段刪 |

## 進行中：全專案 code review（暫時）

使用者正分組、分次重新做全專案的 code review（強度 xhigh），因為前期沒有用過。分組、每組的流程、進度與每組的發現都記在 [`docs/code-review-plan.md`](docs/code-review-plan.md)。**被要求「開始檢查第 N 組」時，先讀那份檔案並照裡面的流程做；沒被要求就不要自己開始跑。** 全部組別完成後，刪掉那個檔案與這一段。

## Commands

### Local dev
```bash
# 前端 (http://localhost:1069)
cd hosting && npm install && npm run dev

# API (worker/.dev.vars 需先手動建立，見 README「本機開發」章節)
cd worker && npm install && npm run dev
```
Windows PowerShell 5.1 不支援 `&&`，上面這種串起來的指令要分成兩行執行。Both dev servers are also registered in `.claude/launch.json` (`worldgym-hosting`, `worldgym-worker`) for use with the preview/browser tools. 兩個都直接用 `node` 啟動（不經 bash/npm），Mac 與 Windows 通用，前提是 `hosting/`、`worker/` 都跑過 `npm install`。`hosting/dev.mjs` 把 wrangler 狀態存在 `os.tmpdir()` 底下：`hosting/wrangler.jsonc` 的 `assets.directory` 是 `..`（整個 repo），狀態若放在 repo 內（預設的 `.wrangler/state`）會被當成資源異動而無限重新載入。

### Deploy

**日常部署＝push 到 `main` 就好。** 靜態站（Pages）與 Worker 都已設定 Cloudflare 自動部署（細節見下面兩段），push 完不需要再手動部署（`wrangler deploy`、`pages deploy` 只在緊急、要不經 Git 立刻上線時才用），也不需要事後輪詢 `wrangler deployments list`、等建置完成來確認部署狀態——除非使用者明確要求驗證線上行為。使用者說「push」或「push 並部署」時，只做 push 並回報 commit 範圍。

**靜態站（Cloudflare Pages `worldgym`，https://worldgym.pages.dev）：push 到 `main` 就會自動部署。** 這個 Pages 專案連了 GitHub（`LionsKao/worldgym`），生產分支是 `main`、自動部署開著，Cloudflare 會從 Git 抓該 commit 的內容、在 repo 根目錄建置（沒有 build 指令，`functions/` 會一起打包）。所以：
- 發布的是**已 push 的 commit**，不是你電腦上的工作目錄，不會夾帶未 commit 的檔案。
- 沒 push 的 commit 在 Dashboard 按「Retry deployment」會失敗（`not our ref`），因為 Cloudflare 抓不到。
- Pages 的 D1 綁定（`DB`）設在 Dashboard 的 Production 環境，要改綁定需重新部署才生效。

**Worker API（`worldgym-api`）也是 push 到 `main` 就自動部署（Cloudflare Workers Builds）。** 設定在 Dashboard → Workers 和 Pages → worldgym-api → 設定 → 建置：Git 存放庫 `LionsKao/worldgym`、生產分支 `main`、根目錄 `worker`、部署指令 `npx wrangler deploy`、監看路徑 `*`（**任何**檔案有變動的 push——包含只改前端的——都會觸發一次 Worker 建置，約 15 秒到 2 分鐘）；「非生產分支的組建」有開（推到其他分支只會用 `wrangler versions upload` 建預覽版本，不影響線上）。Dashboard 的部署紀錄裡，標「建置 ⎇ main」的是 Git 觸發、標「已手動部署 / Wrangler」的是用指令部署。所以：
- **push 到 `main` ＝ 同時部署 Pages 與 Worker**，沒有「只 push、先不部署 Worker」這個選項。想先不上線，就推到別的分支，或晚點再 push。
- Worker 程式碼與 D1 migration 是分開的：自動部署**不會**跑 migration。改了 schema 要先 `wrangler d1 execute ... --remote --file=migrations/xxx.sql`（或確保新舊程式碼都相容），再 push。
- 手動部署只在要「不經 push、立刻上線」時用：
```bash
cd worker && npm run deploy     # 部署 API (wrangler deploy)
```

**緊急/手動部署 Pages（不經 Git）**：一定要在 repo **根目錄**執行，這種部署發布的是**當下工作目錄**的檔案（含還沒 commit 的），部署前先 `git status` 確認乾淨：
```bash
worker/node_modules/.bin/wrangler pages deploy . --project-name worldgym --branch main
```
**不要在 `hosting/` 下執行 `pages deploy ..`**：wrangler 是用「目前工作目錄」下的 `functions/` 找 Pages Functions，不是用部署目錄；在 `hosting/` 執行會找不到 `functions/`，整份 Functions（`_middleware.js` 的台灣 IP 限制、`index.js` 的伺服器端注入）都不會被打包上線。部署後可到 Dashboard → worldgym → 部署，確認該次部署有 Functions。（`hosting/package.json` 的 `deploy` 腳本已改成在根目錄執行。）

Worker tail logs: `cd worker && npm run tail`

D1 query/migration against production:
```bash
cd worker
npx wrangler d1 execute worldgym-schedule --remote --command="SELECT ..."
npx wrangler d1 execute worldgym-schedule --remote --file=migrations/xxx.sql
```
wrangler 的 OAuth 權杖過期後，第一次 `d1 execute --remote` 會回 `code: 7403`（not authorized）：先跑一次 `npx wrangler whoami` 讓它換發權杖再重試，不是權限被撤銷；套用 migration 檔要加 `--yes`，沒加不會套用。

分店清單一致性檢查（新增/調整分店後一定要跑）：
```bash
cd worker && npm run check:branches -- --base=origin/main
```
分店資料散在 `worker/src/branches-seed.js`（唯一來源）、`script.js` 的 `BRANCH_SLUG_ORDER`、`index.html` 的分店 pill 與備援用的靜態 `sitemap.xml`，上面這支腳本只讀檔、檢查這幾處是否對得上；**加上 `--base=<git ref>` 才會驗證 seed 的順序「只能往後附加」**（順序一變，舊的短代碼分享網址就會指到別間分店）。**本站只收「不用付費的團體課」，官網有、但沒收進 seed 的分店都是刻意的**（Express 店等），記在 `worker/src/branches-excluded.js` 的 `EXCLUDED_BRANCHES`。收到 Teams「疑似新分店」通知時：有不用付費的團課 → 加進 seed（`BRANCH_SLUG_ORDER`、`index.html` pill 一起，只能往後附加）；不收 → 加進 `EXCLUDED_BRANCHES` 並寫理由；同一個 slug 不能同時在兩邊（`check:branches` 會擋）。完整流程、`EXPECTED_MISSING_FROM_SITEMAP` 與預售分店的處理見 [`docs/branches.md`](docs/branches.md)。

靜態資源版號檢查（**改了 CSS／JS／icon 之後、commit 或 push 之前一定要跑**，見「靜態資源快取」）：
```bash
cd worker && npm run check:versions -- --base=origin/main
```
CSS／JS／icon 快取 30 天，全靠 `?v=` 版號換新，版號是人工維護的。這支腳本只讀檔，檢查：每個引用本站資源的地方（三個 html、`manifest.json`、`sw.js` 的通知圖示、`script.js` 載入 Chart.js 的網址）都帶 `?v=` 且檔案存在、同一個檔案各處版號相同（例如 `style.css` 三頁要一樣）；**加上 `--base=<git ref>` 才會抓「檔案內容改了、版號沒加」**——這是最容易漏、一漏使用者最久一個月看到舊檔的錯誤。有錯誤 exit code 為 1。

語音搜尋比對引擎的回歸測試（**改了 `voice-search.js`、別名表或 `index.html` 的分店 pill 之後、commit 前跑**，約 2 秒，細節見 `docs/voice-search.md` 的「比對引擎的回歸測試」）：
```bash
cd worker && npm run test:voice
```

除了上面的兩支檢查腳本和語音比對測試，這個 repo 沒有其他測試，也沒有 lint／build 指令。

### 部署注意
`hosting/wrangler.jsonc` 是另一套 Workers Assets 設定，`name: "worldgym-web"`，曾經對應過一個叫 `worldgym-web.lions2100.workers.dev` 的 Worker，但那個 Worker 已刪除——它跟 `worldgym.pages.dev` 是互相獨立、不互相依賴的兩個部署目標，且沒有 `functions/_middleware.js` 的台灣 IP 限制。不要再用 `npx wrangler deploy` 部署到它。

**Pages 會把整個 repo 根目錄當成靜態資源發布，而且不會套用 `.assetsignore`**（那是 Workers Assets 的機制，Pages 沒有這個功能）。所以 `worker/`、`hosting/`、`docs/`、`*.md`、`.claude/`、`.gitignore` 這類不屬於網站的檔案，是靠 `functions/_middleware.js` 的 `isBlockedPath()` 一律回 404 擋掉（路徑先 decode 再比對，擋百分比編碼繞過）。新增不該公開的資料夾或檔案類型時，要記得加進 `BLOCKED_TOP_DIRS`。手動部署時，`worker/.dev.vars` 這類密鑰檔也會被上傳（雖然讀不到），部署前仍要確認它不在工作目錄裡。

## Architecture

```
index.html / script.js / style.css   前端：課表查詢頁 + 首頁廣告橫幅 + 首頁公開排行報表
common.js                            前台與後台共用的前端工具：API 網域 WORKER_BASE（兩頁只在這裡宣告一份，script.js／admin.js 不能再宣告同名的頂層 const）、pad2、escapeHtml、readJsonOrThrow/fetchJson、isStandaloneDisplay、自製下拉選單、台灣今天日期 todayIso、日期加減 addDaysIso 與月份計算、折線圖工廠 createLineChart、圖表主題色 chartTheme／retintCharts、下拉重新整理
ga-init.js                           GA4 初始化（只有 index.html 載入，必須同步載入；因 CSP 不允許 inline script 而獨立成檔）
theme-init.js                        淺色／深色主題初始化（只有 index.html 載入，必須在 <head> 同步載入、趕在第一次繪製前貼 data-theme；同樣因 CSP 獨立成檔，見「深色模式」）
css-async.js                         非阻塞載入 Font Awesome CSS（同樣因 CSP；index.html、admin.html 都載入）
load-guard.js                        載入保險（只有 index.html 載入，放在 body 最後、common.js 與 script.js 之前；同樣因 CSP 獨立成檔）：載入遮罩蓋太久或 script.js／common.js 載入失敗時，在遮罩上顯示說明與「重新整理」鈕，見「查詢流程的地雷」③
voice-search.js                      語音搜尋的比對引擎（分店/課程/老師/星期/時段/教室），第一次點麥克風才動態載入（見「語音搜尋」）
newyear-fireworks.js                 跨年煙火彩蛋（2026-12-31 ~ 2027-01-01 02:00），只在期間內才動態載入（見「彩蛋：跨年煙火」）；過期可刪
manifest.json / sw.js / icons/       PWA + Service Worker（推播提醒用）。**`manifest.json` 的 `short_name` 與 `index.html` 的 `apple-mobile-web-app-title` 必須維持四個字「課表查詢」**（iPhone 加到主畫面後圖示下面只放得下四個中文，使用者 2026-10-22 指定；網站名稱一致化時這兩處排除在外）
admin.html / admin.js                後台：登入、報表（Chart.js）、手動重抓與清除孤兒資料
vendor/chart.umd.min.js              Chart.js，vendor 進來不吃 CDN
vendor/html2canvas.min.js            結果頁「下載圖片」用，點了才動態載入，vendor 進來不吃 CDN（見 `docs/result-page-buttons.md`）
403.html / 404.html / robots.txt / llms.txt / sitemap.xml   sitemap.xml 與 llms.txt 是動態版失敗時的備援靜態檔；403.html 是海外 IP 被擋時回的頁面（見「台灣 IP 限制」）
GA_EVENTS.md                         前端送出的 GA4 事件清單
functions/_middleware.js             Cloudflare Pages Functions：只放行台灣 IP（爬蟲 UA 例外）、擋掉非網站檔案（worker/、*.md、點開頭檔案等）回 404
functions/index.js                  Pages Function：單一分店網址在伺服器端注入課表（見下方「伺服器端注入課表」）
functions/sitemap.xml.js            動態 /sitemap.xml（備援：根目錄靜態 sitemap.xml）
functions/llms.txt.js               動態 /llms.txt（備援：根目錄靜態 llms.txt）
functions/_lib/                     注入設定與 SITE_ORIGIN（ssrConfig.js）、實作（ssrBranch.js）、slug 網址（branchUrl.js）、
                                    分店查找表（branches.js）、D1 逾時與 Cache API 共用流程（util.js）、
                                    有課表的分店清單（scheduleBranches.js，sitemap 與 llms.txt 共用）、sitemap.js、llms.js
_headers                             Pages 回應標頭：安全標頭與 CSP（見「安全標頭與 CSP」）、Permissions-Policy（語音搜尋需要 microphone=(self)，見「語音搜尋」）、CSS／JS／icon 的 30 天快取（見「靜態資源快取」）
docs/                                較長的功能設計紀錄（清單見上面「文件分工」）、known-decisions.md、handoff.md，不公開（會被 _middleware.js 擋掉）；改該功能前先讀
hosting/                             只用於本機開發（dev.mjs 啟動 wrangler 靜態伺服器），不是正式部署目標
worker/
  src/index.js                      路由表 ROUTES（限流、後台驗證統一處理）/ CORS / 入口 / cron scheduled()；含 POST /transcribeVoice（iOS 語音搜尋的 Workers AI 轉文字，見「語音搜尋」）
  src/crawlers.js                   海外 IP 存取判斷：爬蟲 UA 清單（Pages 的 _middleware.js 也 import 這份）+ 只放行的唯讀路徑
  src/util.js                       共用小工具：台灣時間（nowTaiwanIso 等）、fnv1aHex、限流用的 IP key（ipLimitKey，IPv6 取 /64）、爬官網的 UA、推 Teams；functions/ 也會 import
  src/queryClasses.js               課表查詢邏輯
  src/scrape.js                     爬蟲邏輯（重抓官網課表寫入 D1）
  src/branchScan.js                 每月比對官網 sitemap 與 branches-seed.js，有差異才通知 Teams（只通知，不改資料）；已知不收的網址（branches-excluded.js）不算差異
  src/reminders.js                  課前推播提醒：登記/取消/到期發送 Web Push
  src/analytics.js                  報表的「明細 + 月度彙總」合併查詢與每月壓縮（rollupAnalyticsEvents）
  src/branches-seed.js              分店清單固定資料
  src/branches-excluded.js          月度掃描用：官網有、但刻意不收的分店（EXCLUDED_BRANCHES，附理由）＋已收進 seed、官網 sitemap 還沒有的預售分店（EXPECTED_MISSING_FROM_SITEMAP）
  scripts/check-branches.mjs        分店清單一致性檢查（npm run check:branches，見 Commands）
  scripts/check-versions.mjs        靜態資源版號檢查（npm run check:versions，見 Commands 與「靜態資源快取」）
  scripts/test-voice.mjs            語音搜尋比對引擎的回歸測試（npm run test:voice，見「語音搜尋」）；案例在 voice-cases.mjs，
                                    課程與老師的凍結快照在 voice-fixtures.json（devDependency：jsdom）
  schema.sql                        D1 完整 schema（只能對全新資料庫執行，見檔頭警告）
  migrations/                       針對既有正式資料庫的單張 table migration
```

前端呼叫 `worker` 的 API（`/queryClasses` 等），API 讀寫 D1（`worldgym-schedule`）。`worker/wrangler.toml` 的 `[triggers]` 有五個 cron：`*/5 * * * *` 每 5 分鐘掃描課前推播是否到期；`0 19 * * *`、`0 9 * * *`（台灣時間 03:00/17:00）各自動重抓一次全部分店（需要 Workers Paid，單次執行 subrequest 上限拉到 1000 才跑得完 111 間分店；跑完會檢查結果，**失敗的分店達一半以上、整輪丟例外、或全部合計寫入 0 筆課程**就發 Teams 通知，一天最多兩則，少數幾間失敗不通知——入口是 `scrape.js` 的 `runScheduledScrape`，後台手動重抓不發；爬蟲失敗時 D1 保留舊資料、網站照常運作，所以沒有這則通知就沒人會發現課表在變舊）；`0 20 1 * *`（cron 是 UTC：UTC 1 號 20:00＝台灣每月 2 號 04:00）做兩件互不相關的事：把當月以前（實務上是剛結束的上個月）的報表明細壓縮成月度彙總並刪掉明細，以及另外清掉 `query_access_log` 90 天前的紀錄（90 天只針對這張表）；`0 21 2 * *`（UTC 2 號 21:00＝台灣每月 3 號 05:00）跑分店清單掃描。也可以透過 `admin.html` 手動觸發重抓。

### D1 資料表（完整定義見 worker/schema.sql）

完整設計（資料表一覽、事件表索引原則、時間戳慣例、爬蟲寫入方式）在 [`docs/data-pipeline.md`](docs/data-pipeline.md)，**改 `worker/schema.sql`、`scrape.js`、`analytics.js`、或任何會碰 D1 事件表的查詢之前先讀**。表的完整定義以 `worker/schema.sql` 為準。常踩的地雷：
- **`branches` 是只寫不讀的殘留表**：分店清單的唯一來源是 `branches-seed.js`，不要以為分店清單在 D1，也不要新增讀它的程式。
- **時間戳一律用台灣時間（`+08:00`），不是 UTC**：用 `worker/src/util.js` 的 `nowTaiwanIso()` 等函式（前端用 `common.js` 的 `todayIso()`），不要自己寫 `Date.now() + 8 * 3600 * 1000`，也不要用 `new Date().toISOString()`。
- **爬蟲寫入 `classes`：先 upsert 這一輪全部的列、最後一批清掉這間分店 `scrapedAt` 比這一輪舊的列**，不是先整間刪光再寫；同一間分店同一輪共用同一個 `scrapedAt`；upsert 用 `ON CONFLICT(id) DO UPDATE SET`，不要改回 `INSERT OR REPLACE`。
- **官網課表 API 出錯時 HTTP 狀態仍是 200**（`status:false`、有 `exception`）：必須當成失敗丟錯，不能當成空陣列，否則官網一出錯就會清空整間分店；對官網的請求一律帶逾時 `OFFICIAL_SITE_TIMEOUT_MS`。
- **事件表（`*_events`）只保留當月**，每月 cron 壓縮進 `*_monthly`。新增或改動會碰這些表的查詢前，先用 `EXPLAIN QUERY PLAN` 確認用到哪個索引，索引只留真的用到的；**每月壓縮每個月份是一個 `db.batch()`，用 `INSERT ... SELECT` 現算並在同一批刪明細，不要改成先 SELECT 回 JS 再 INSERT**（兩輪同時跑會把月度總數蓋成 0）。
- **`schema.sql` 只能對全新資料庫執行**；對既有正式庫要在 `worker/migrations/` 新增檔案、用 `wrangler d1 execute --remote --file=` 執行。
- **`ads`**：橫幅 `#adBanner` 在 `index.html` 預設 `hidden`，不要改回顯示。臨時公告是 `script.js` 的 `SITE_NOTICE`（`text`、`startDate`、`endDate`，今天早於 `endDate` 且不早於 `startDate` 才顯示，優先於廣告），要發新公告就改它並把 `script.js` 版號加一，不需要 migration，不要走 `ads` 資料表。公告文字別超過約 48 字（手機 375px 寬會被 `-webkit-line-clamp:3` 截掉），也不要替分店宣布停課（本站非官方，一律請大家看官網公告）。

### 推播提醒 (PWA)
課表頁需先加到主畫面成為 PWA 才顯示鈴鐺按鈕（`script.js` 的 `isPWAInstalled()` 判斷 `display-mode: standalone`；本機測試可在網址加 `?pwa=1` 繞過）。登記提醒流程：前端 `sw.js` 註冊 Service Worker 拿 Push 訂閱 → `/registerReminder` 存 D1 → worker cron 每 5 分鐘掃到期提醒 → `reminders.js` 用 VAPID 金鑰簽署推播內容送出 → `sw.js` 的 `push` 事件顯示通知。
課前幾分鐘由使用者在點鈴鐺跳出的小視窗選 30/60/90（前端 `script.js` 的 `REMIND_MINUTES_OPTIONS`、`index.html` 的 `remindLead` radio、後端 `reminders.js` 的 `REMIND_MINUTES_OPTIONS` 白名單三處要一致；`/registerReminder` 沒帶 `remindMinutes` 視為 30，帶了不在白名單回 400）。一堂課只有一個提醒時間：`buildReminderId` 不含分鐘數，重複登記是覆蓋；黃鈴鐺點一下直接取消，要改時間就取消後重登。`reminders.remindMinutes` 只給畫面顯示「課前 N 分鐘」用，**cron 發送只看 `remindAt`**。上次選的值存 localStorage `wg_remind_minutes`，只用來預選。
到期掃描 `dispatchDueReminders`：每筆推播有 10 秒逾時（`PUSH_TIMEOUT_MS`，一筆一筆依序送，卡住一筆後面全部等著）；處理完的提醒每 20 筆就刪一次、結束前再刪一次（`DELETE_CHUNK_SIZE`），**不要改回整輪送完才一次刪**——執行到一半被平台砍掉時，已經送出的會留在資料庫、被下一個 5 分鐘再送一次；課已經開始（`classAt` 早於現在，例如排程停擺後補跑）的直接丟掉不送。前端取消與讀取清單（`cancelReminderRequest`、`fetchMyReminders`）一定要檢查 `res.ok`：`fetch` 遇到 429／500 也會正常 resolve，不檢查的話，取消失敗畫面卻顯示「已取消」（伺服器還留著、課前照樣收到通知），讀取失敗會被當成「沒有通知」而把清單與鈴鐺狀態清掉。

### 台灣 IP 限制與爬蟲例外
Pages（`functions/_middleware.js`）與 Worker（`worker/src/index.js` 開頭）都只放行台灣 IP（`cf.country` 沒值，如本機開發，一律放行）。已知搜尋引擎/AI 爬蟲（Googlebot、GPTBot、ClaudeBot、Claude-User 等，UA 清單 `CRAWLER_UA_PATTERN`）例外：
- Pages：整個站都放行（robots.txt / sitemap.xml / llms.txt 一律放行，不看 UA 也不看 IP；llms.txt 是給各家 AI 讀的，AI 的 UA 追不完，擋了沒意義）。
- Worker：只放行唯讀的 `GET /filterOptions`、`GET /issueToken`、`POST /queryClasses`（含這三個路徑的 `OPTIONS` preflight），其餘端點（打點、後台、統計、推播登記、留言…）對海外爬蟲一律 403，避免爬蟲渲染頁面時污染統計。判斷邏輯在 `worker/src/crawlers.js` 的 `isRequestAllowed`，token 與每 IP 流量限制照舊，沒有為爬蟲另開後門。
- **`CRAWLER_UA_PATTERN` 只有一份，在 `worker/src/crawlers.js`**，`functions/_middleware.js` 直接 import 它（`functions/` 本來就會 import `worker/src/` 的檔案，Pages 打包時一起包進去），要增減爬蟲只改那一處。
- UA 只能用來決定「放不放行」，不可以依 UA 回傳不同內容（cloaking）。
- **被擋時的回應（Pages）**：瀏覽器開頁面（GET 且 Accept 含 text/html）回帶樣式的 403 頁（根目錄 `403.html`，仿 `404.html`，由 `_middleware.js` 的 `forbiddenResponse()` 從 `env.ASSETS` 讀 `/403`——Pages 會把 `/403.html` 308 轉址到 `/403`，所以要請 `/403`；回應帶 `Cache-Control: no-store`、`X-Robots-Tag: noindex`），其餘請求（腳本、API、HEAD）仍是純文字 `Forbidden`，讀不到 `403.html` 也退回純文字。海外使用者的瀏覽器要靠 `style.css` 才有樣式，所以 `/style.css` 在 `PUBLIC_ASSET_PATHS` 裡不受 IP 限制（它本來就是公開檔案）；其他資源（script.js、icons）照舊擋。Worker API 的 403 還是純文字（給程式讀的，不需要頁面）。

### 伺服器端注入課表（SSR）
完整設計在 [`docs/ssr.md`](docs/ssr.md)，**改 `functions/` 底下任何檔案之前先讀**。目的：讓不執行 JS 的爬蟲（多數 AI 爬蟲）也讀得到單一分店課表。摘要與地雷：
- `functions/index.js` 只處理 `/`：網址正規化後剛好是「單一分店 + `room=1`」才查 D1 並用 HTMLRewriter 改寫 `index.html`，其餘網址一律 `context.next()` 原樣放行。退回原頁的原因看回應標頭 `X-SSR-Status`（要用 GET，HEAD 不會經過這個 Function）。
- 動態 `/sitemap.xml` 與 `/llms.txt`（邏輯在 `functions/_lib/`）任何失敗都退回根目錄的靜態檔，**靜態檔要留著當備援**。
- **暫時的診斷檔 `/sitemap-static.xml`**（根目錄靜態檔＋`functions/_middleware.js` 的 `PUBLIC_CRAWLER_PATHS` 那一項）：Search Console 對 `/sitemap.xml` 一直顯示「無法讀取」，用它來對照。**使用者說 Search Console 的 `sitemap.xml` 顯示「成功」後，把這個檔與那一項刪掉**（Search Console 裡那份由使用者自己移除），不要留成長期維護的第二份 sitemap。
- **給爬蟲與 AI 看的分店網址一律用 slug**，由 `functions/_lib/branchUrl.js` 的 `branchPageUrl()` 統一產生（canonical、sitemap、llms.txt 共用，不要各自拼）。短代碼只留給前端分享網址（`script.js` 的 `buildShareUrl`）與舊連結相容：**短代碼 = `branches-seed.js` 的陣列位置，與 `script.js` 的 `BRANCH_SLUG_ORDER` 順序必須一致、只能往後附加**，改完跑 `check:branches`。
- 分店頁的 JSON-LD **刻意只用 WebSite＋WebPage**，不輸出地址、電話、座標、評分、Event 等（課表區塊視覺隱藏，結構化資料要與可見內容相符，也不能替真實的健身房建立實體）。`llms.txt` 要寫明「非官方」、資料來源與「僅開放台灣地區使用」，刻意不列 API 端點、後台、技術架構。所有 UA 拿到的內容完全相同，不可以依 UA 回傳不同內容。
- D1 的片段用 Cache API 快取（key 由 `functions/_lib/util.js` 的 `cacheRequest()` 產生，版號只在那裡改一處）；D1 逾時（1.5 秒）、查不到、超過 250 筆、出錯一律退回原頁，不回錯誤頁。Pages 專案的 D1 綁定（`DB`）設在 Cloudflare Dashboard，不在版控裡。

### /queryClasses 防濫用
完整設計在 [`docs/query-api.md`](docs/query-api.md)，**改 `/queryClasses`、`/issueToken`、`worker/src/queryClasses.js`、或前端查詢流程（`runSearchAndShowResults`、`init`）之前先讀**。匿名公開端點，做不到真正私有，只拉高濫用成本：每 IP 每分鐘限流、15 分鐘效期的 HMAC token、結果筆數上限 `RESULT_HARD_CAP`、D1 每個查詢最多 100 個綁定參數。地雷：
- **限流與登入鎖定一律用 `ipKey`（IPv6 只取前 64 位），不要拿完整位址 `ip` 當 key**；`ip` 只給 `query_access_log` 寫存取紀錄。
- 新增篩選條件要把它的參數數算進 `queryClasses` 的 `D1_PARAM_SAFETY_LIMIT` 判斷（漏算會在條件塞滿時 500）；比對白名單用 `Object.hasOwn`，不要用 `obj[key]`。
- **前端查詢結果快取**（`runScheduleQueryCached`）只存在頁面記憶體、不寫 localStorage，TTL 從抓回來起算、不要延長。
- 查詢流程：查詢可能同時有兩個在跑（`searchRunSeq`，過時的結果不能碰畫面）；提示框定位用元素的位置，掛在隱藏元素上會跑到畫面外；**`init()` 蓋著載入遮罩時等的每一步都要有上限（`withTimeout`）**；會回 JSON 錯誤內容的端點一律用 `fetchJson`，不要 `fetch().then(r => r.json())`；`load-guard.js` 是 `script.js` 根本跑不起來時的保險。

### 後台報表 / 首頁公開排行
完整設計在 [`docs/admin-and-stats.md`](docs/admin-and-stats.md)（後台報表、首頁公開排行、公開打點端點的驗證原則、後台登入），**改 `admin.js`、`/xxxStats` 端點或任何打點端點之前先讀**。地雷：
- **新增端點只要在 `worker/src/index.js` 的 `ROUTES` 表加一列**（`"METHOD /path"`，填 `limit`、後台端點加 `admin: true`、要帶 `/issueToken` token 的加 `queryToken: true`）：限流、後台驗證、token 驗證與各種錯誤回應都由 `fetch()` 統一處理，handler 只寫業務邏輯。
- 首頁公開排行的四個端點用 `cachedStats()` 在 isolate 記憶體再快取 5 分鐘，改這幾個端點時別繞過它；折線圖 Y 軸上限由 `niceAxisMax()` 決定，不要改回讓 Chart.js 自己算。
- **公開打點端點要驗證內容，不能什麼字串都收**：分店名稱必須在 `branches-seed.js`、老師與課程名稱必須在 `meta_filter_options`、`clientId` 必須是 UUID（轉小寫）、`resultCount` 上限 1200、JSON body 上限 32KB（`readJson`）。新增會顯示在公開頁面上的打點時照這個原則做。

**縮課日標記**：國定假日（含補假）當天，分店改用假日課表，開課時間大多落在整點或 30 分（平常平日是每堂隔 10 分鐘），官方資料沒有任何假日欄位。`script.js` 的 `REDUCED_SCHEDULE_DATES`（目前是 `2026-10-24`、`2026-10-25`、`2026-10-26` 光復節連假：週六、週日、補假週一）是**人工維護的日期清單**，**只看日期**：結果列裡日期在清單裡的課（所有分店、所有課）都會把「週一」這類星期兩個字變成紅色（`.result-reduced-weekday`，用 `--coral`、跟最愛預設的紅同一個；只改顏色，沒有圖示、日期或提示）。**刻意不加「開課時間是整點或 30 分」的條件**：實測 10/26 有 16 間分店、33 堂課在 :10／:20／:40／:50 開始（例如長春 09:40 的瑜伽球），但整天仍是假日課表，用開課時間判斷會漏標（使用者 2026-10-20 確認）。**每次有新的補假日期就要手動加進清單**；連假裡的週六日要是也縮課（光復節連假的 10/24、10/25 使用者 2026-10-22 確認有縮課），也要一起列進去；一般週末本來就是假日課表、不是縮課，不要整批列。資料庫只存今天起 8 天內的完整課表，第 8～14 天只有代課，所以假日在 8 天以外時，列出來的只有代課、紅字也看不到完整情況。

**我的最愛的編輯**：最愛只存在 localStorage `wg_favorites`，**沒有 id、用陣列位置辨識**；編輯入口是長按晶片（短按仍是套用並查詢，所以編輯不能綁在一般點擊上）；編輯只改名稱／圖示／顏色／順序，`state`（篩選條件）不動。編輯與刪除只送 GA 事件，**不打 `/trackFavorite`**。「長按最愛可以編輯」的提示 pill 是永久的。**最愛晶片的彩虹／奶油底色與紅綠斜紋樣式（`.fav-rainbow*`、`.fav-cream*`、`.fav-xmas-stripe`、`FAV_RAINBOW_CLASSES`、相關 CSS 變數）要永久保留**，不然已存成那些顏色的最愛會失去底色。完整說明見 [`docs/favorites-and-theme.md`](docs/favorites-and-theme.md)。

**結果頁底部按鈕列**（使用者 2026-10-29 決定；以前「加到最愛」在篩選頁最下面的設定卡，現在那張卡整個移除）：由左到右是粉色愛心 `#addFavoriteBtn`、返回、綠色複製鈕 `#copyMenuBtn`。完整設計與取捨（GA 數字、下載圖片的各種限制、iOS 處理與實機回報的來龍去脈）在 [`docs/result-page-buttons.md`](docs/result-page-buttons.md)，**改這排按鈕或下載圖片之前先讀**。改動時的地雷：
- **愛心**開 `#addFavoriteModal`（新增模式）。這組篩選已經在最愛裡就變灰，用 `.gray-btn`＋`aria-disabled`，**不是 `disabled`**（才按得下去、顯示提示「這組篩選已經是最愛了」）；比對用 `filterStateKey()`（每組值排序後比），`updateFavoriteHeart()` 在 `showResultView()` 與 `renderFavorites()` 呼叫。
- **複製鈕**點開往上長出三顆**純圖示**按鈕（使用者決定不要文字）：複製文字、複製連結、下載圖片。GA 事件 `copy_results`、`share_url` 名稱不能改（維持跟舊數字可比）。
- **下載圖片**用 `vendor/html2canvas.min.js`，點了才動態載入（`loadHtml2Canvas()`）。截圖目標只有 `#resultArea`（課程列）；圖片寬度固定手機寬度、不透明；截圖期間會鎖住返回鈕與 `.page` 的點擊，避免截到不是點擊當下的畫面；html2canvas 畫不出模糊 `box-shadow`，所以用 `onclone` 拿掉所有 `.sheet` 的陰影。不想出現在圖裡的元素加 `data-export-exclude`，視覺隱藏的靠 `.visually-hidden`，**不要回頭在函式裡逐一列舉元素**。
- **iOS／Safari**：`<a download>` 不會存檔，改顯示在 `#downloadImagePreviewModal` 讓使用者長按儲存（CSP 的 `img-src` 因此要有 `blob:`）；頁面上任何 `loading="lazy"` 的圖片會讓 html2canvas 在 Safari 永遠卡住，所以截圖前要先在**真實頁面**把它們改成 eager 並等載入（放在 `onclone` 無效）。桌面 Chrome 測不出這個問題，要實機 iPhone 驗證。
- 能存最愛的前提是進得了結果頁：超過 250 筆（只提示縮小條件）或查無課程（只顯示提示）的組合都不進結果頁、存不了。使用者 2026-10-29 確認這是刻意的：查不到的組合存了也沒用，先看結果再決定要不要加。
- 第一次新增最愛的「長按可編輯」提示掛在愛心鈕上（文字「已加入最愛，回篩選頁長按可編輯」），不能掛在最愛晶片上：新增時 `#favoriteSheet` 是隱藏的，量不到位置，提示會跑到畫面外。
- **沒有最愛時，篩選頁最上面的「我的最愛」卡片（`#favoriteSheet`）整張隱藏**（使用者 2026-11-11 決定；原本那張卡在沒有最愛時顯示一句「查詢後按結果頁下方的愛心加入最愛」，7 天活躍約 449 人、累計只有 134 人用過最愛，多數人每次開頁都先看到一張用不到的卡、真正的篩選被往下推）。做法：`renderFavorites()` 依有沒有最愛切換獨立 class `fav-none`（`style.css` 的 `#favoriteSheet.fav-none{display:none}`），**不碰 `hidden`**——`showFilterView` 等處會直接切 `hidden`，用 `hidden` 的話切回篩選頁時會把空卡片又翻出來；`index.html` 預設就帶 `fav-none`，載入時不會先閃一下。代價是篩選頁沒有地方介紹最愛了，入口只剩結果頁底部的愛心鈕。原本的空狀態提示 `FAVORITE_EMPTY_HINT` 與 `.fav-empty-hint` 已刪除；上面「長按最愛可編輯」的提示 pill 不受影響（有最愛才會出現）。刪掉最後一個最愛時整張卡會消失，下面內容會往上跳一下，使用者可接受。

**清除記憶分兩顆按鈕**：「清除篩選記憶」只清 `FILTER_MEMORY_KEYS` 列的 key 後重新整理，「清除我的最愛」只清 `wg_favorites` 並重畫最愛列；**不再整個 `localStorage.clear()`**，`wg_client_id`、`wg_theme` 等要保留。新增「篩選記憶」類的 localStorage key 時要記得加進 `FILTER_MEMORY_KEYS`。細節見 [`docs/favorites-and-theme.md`](docs/favorites-and-theme.md)。

**深色模式**：預設淺色、不跟隨系統，通知頁最下面有切換鈕，偏好存 `wg_theme=dark`（它是偏好、不是篩選記憶）。`theme-init.js` 在 `<head>` 同步載入、趕在第一次繪製前貼 `data-theme`；`style.css` 最後面的 `html[data-theme="dark"]` 區塊翻轉 CSS 變數，`--navy` 同時當底色與文字色，所以文字與邊框用 `--navy-ink`。**新增寫死的顏色（hex、rgba）時要回頭看深色長怎樣；圖表（Chart.js）顏色不要寫死 hex，用 `() => chartTheme().xxx`；`#loadingOverlay` 的底色必須是 `var(--paper,#fff)`**；只有 `index.html` 載入 `theme-init.js`。細節見 [`docs/favorites-and-theme.md`](docs/favorites-and-theme.md)。

**語音搜尋**（使用者 2026-11-09 決定；2026-11-10 用 iPhone 實測通過後正式開放給所有人，沒有開關、沒有偏好設定）。完整設計、原因與實機數字在 [`docs/voice-search.md`](docs/voice-search.md)，**改語音相關程式（`script.js` 的語音區塊、`voice-search.js`、`/transcribeVoice`、後台語音面板）之前先讀**。改動時的地雷：
- **入口**：篩選頁**完全沒勾選任何篩選**時（`hasAnyFilterSelected()`），查詢鈕的放大鏡換成麥克風；比對出條件後**沒有確認畫面**，直接勾選並送出查詢。聖誕樹、投票日印章兩個彩蛋優先。**`#filterForm` 裡的文字輸入按 Enter 會觸發表單送出，沒勾篩選時就等於按下麥克風**，所以搜尋老師框的 `keydown` 在 `micEligible()` 時攔下 Enter 只收鍵盤（輸入法組字中的 Enter 不攔）；表單裡新增任何文字輸入都要照辦。
- **雙軌**：桌面／Android 用原生 `SpeechRecognition`；iOS／iPadOS 完全不走它，改成錄音（上限 7 秒）上傳 Worker 的 `POST /transcribeVoice`、用 Workers AI（whisper-large-v3-turbo）轉文字，原因是 iOS 第二次之後底層音訊送不到辨識引擎（平台問題，JS 繞不過）。分流點是 `useRecorderVoice()`；兩條路徑的比對流程完全共用（`runVoiceProcessing()`）。
- **狀態機**：`voiceRecognitionState` 四態（`idle`／`starting`／`listening`／`processing`），`starting` 起就鎖住重置鈕、通知鈕、六組篩選 checkbox，以及最愛晶片與分店區的距離／全選鈕（`setVoiceRecordingLock`；之後新增任何會改篩選或直接查詢的控制項，都要加進去，不然語音結果回來時會悄悄蓋掉手動的改動）；任何出口都要走 `resetVoiceUI()`，iOS 錄音的麥克風（每條 track 都要 `stop()`，橘點才會消失）也靠它放開。**`starting`／`processing` 期間的每一個等待都要有上限**（等麥克風、上傳含讀回應內容 `VOICE_TRANSCRIBE_TIMEOUT_MS`、載入比對引擎 `VOICE_ENGINE_LOAD_TIMEOUT_MS`），不然一卡住就停在這個狀態、篩選全被鎖住，只能重新整理；新增等待步驟比照辦理。
- **SpeechRecognition 路徑的三條硬規定**：①點擊到 `recognition.start()` 之間不能有任何 `await`／`.then()`（iOS Safari 會悄悄收不到音、而且沒有錯誤訊息）；②已拿到結果的 session 不要手動 `abort()`／`stop()`（會讓整個分頁的音訊狀態卡住）；③收尾一律先 `detachRecognitionHandlers()` 再 abort。
- **`/transcribeVoice`**：要帶 `/issueToken` 的 `X-Query-Token`；大小 200 byte～256KB（成本照音訊秒數算、Worker 只量得到位元組，上限不要放寬）；全站每日 2000 次；**音檔只存在這次請求的記憶體，不寫 D1／KV、不進 log**；`initial_prompt` 刻意不放任何具體分店／星期／課程（Whisper 遇到太短太吵的音訊會把提示語吐回來，而語音比對到完整條件會直接送出查詢）。
- **隱私**：`index.html` 的 `#privacyTooltip` 有一句「語音會離開使用者裝置」的揭露，**改變音檔處理方式時要同步改這句**。
- **權限標頭**：`_headers` 的 `Permissions-Policy` 要是 `microphone=(self)`（只在首頁生效）；`/admin`、`/admin.html`、`/403`、`/404` 用 `! Permissions-Policy` 拔掉繼承值（見「安全標頭與 CSP」）。
- **比對引擎**（`voice-search.js`，純字串比對加拼音同音字容錯，不是 AI／LLM）：詞彙跨類別依長度由長到短掃描，字元一旦被較長的詞佔用，較短的詞就不能用同一段文字；拼音比對有一整串防誤判規則（純英文詞、單字名字、音節切法、字的邊界）。**改了 `voice-search.js`、別名表或 `index.html` 的分店 pill 之後、commit 前跑 `cd worker && npm run test:voice`**；案例在 `worker/scripts/voice-cases.mjs`，`npm run test:voice -- --say="句子"` 可以直接看一句話的比對結果。
- **後台語音面板**（`GET /voiceStats`、`voice_daily`）只涵蓋 iOS／iPadOS；桌面與 Android 不經 Worker，沒有成功率或使用量數據，只能看 GA。

**限時彩蛋**（完整設計與各彩蛋「過期後可刪」的清單在 [`docs/easter-eggs.md`](docs/easter-eggs.md)，**改彩蛋、或過期後要刪之前先讀**）：日期用台灣時間判斷、過期自動不再出現，網址加參數可以在期間外預覽。
- **彩蛋：投票日**（2026-11-28 當天，`VOTE_START_DATE`／`VOTE_END_DATE`，`?vote=1`）：查詢鈕變成「圈選印章」，全由 `style.css` 的 `html.vote #scheduleSubmitBtn` 處理、JS 的圖示邏輯沒改；**政治中立**，只用珊瑚與白，不放候選人、政黨、民調。
- **彩蛋：聖誕節**（2026-12-21 ~ 12-26，`XMAS_START_DATE`／`XMAS_END_DATE`，`?xmas=1` 預覽全部、`?snow=1` 只預覽下雪）：下雪（動態載入 `vendor/pure-snow.*`，改了要把 `script.js` 裡的 `?v=` 加一）、查詢鈕換成樹、🎄分頁標題、紅綠斜紋標題、最愛選色視窗第一格的限時色票。
- **彩蛋：跨年煙火**（2026-12-31 00:00 ~ 2027-01-01 02:00，`NEWYEAR_START`／`NEWYEAR_END`，`?newyear=1`）：載入時放一輪、只放一次；淺色使用者先暫時變深色（不寫 `wg_theme`），放完換回；程式在 `newyear-fireworks.js`，只在期間內才動態載入，改了要把 `script.js` 裡它的 `?v=` 加一；等待載入有上限 `NEWYEAR_LOAD_TIMEOUT_MS`，不能拖住載入遮罩。
- **已下線**：同志遊行彩虹標題與紙片（2026-11-17 已刪，明年要用從 git 歷史找回）。
- **過期後整段刪**（刪除清單在 docs/easter-eggs.md）；**唯一要留的是最愛晶片的彩虹底色與紅綠斜紋樣式**（見「我的最愛的編輯」）。明年要用就改日期。

網站沒有帳號系統，「幾個人」的統計靠前端 `localStorage` 存的匿名 `wg_client_id`（`crypto.randomUUID()`），後端用 `COUNT(DISTINCT clientId)` 估算，不對應真實身分。

### 靜態資源快取
**CSS、JS、icon 一律走 `_headers` 快取 30 天（`max-age=2592000`，不加 `immutable`，所以按重新整理仍會向伺服器確認）**：`style.css`、`script.js`、`common.js`、`admin.js`、`ga-init.js`、`theme-init.js`、`css-async.js`、`load-guard.js`、`voice-search.js`、`vendor/*`、`icons/*`、`favicon.ico`。這套做法的前提是**所有引用處都帶 `?v=` 版號**，而且**內容改了就一定要把引用它的地方的版號加一**，否則使用者最久一個月看到舊的——改 JS／CSS／icon 時別忘了（版號的現值以實際檔案與 `check:versions` 為準，這份文件不記數字，記了下次改檔就過時）：
- `style.css`：`index.html`、`admin.html`、`403.html`、`404.html` 四頁**要用同一個版號**（曾經各頁版號各自為政，後台和 404 頁吃到舊樣式）。
- `script.js`（只有 `index.html`）、`admin.js`（只有 `admin.html`）、`common.js`（兩頁都引用，都要排在自己的 script 之前，改了要兩個檔案裡的 `common.js?v=` 一起更新）。
- `ga-init.js`、`theme-init.js`、`css-async.js`、`load-guard.js`、`vendor/chart.umd.min.js`（`admin.html`，以及 `script.js` 的 `loadChartJs()`）、`vendor/html2canvas.min.js`（`script.js` 的 `loadHtml2Canvas()`）：都帶 `?v=`。`voice-search.js`（`script.js` 的 `loadVoiceSearch()`）、`newyear-fireworks.js`（`script.js` 的 `loadNewYearFireworks`，只在跨年期間載入）也一樣。改了這些檔案就把版號往上加——**`check:versions` 現在抓得到這三個延遲載入的 vendor／首次使用才載入的檔案**：它們原本是靠 `createVendorScriptLoader(url, ...)` 傳字面字串當參數載入，不是 `script.src = "..."`／`link.href = "..."` 賦值，腳本原本抓不到版號改了沒（`worker/scripts/check-versions.mjs` 的 `SOURCES` 已經補上 `createVendorScriptLoader\(` 這個分支，兩種寫法都認得）。
- `icons/*`：`index.html`（`og:image`、`twitter:image`、`apple-touch-icon`、QR code）、`manifest.json`、`sw.js`（通知圖示）都帶 `?v=`，換圖就一起加。
- 改完跑 `cd worker && npm run check:versions -- --base=origin/main`，它會抓「引用沒帶版號、各處版號不一致、內容改了版號沒加」。
- 例外：`sw.js` 不長快取（Service Worker 本身要能隨時更新）；`favicon.ico` 是瀏覽器自己隱含請求的，沒辦法帶版號（換 favicon 最久一個月才會更新）；HTML、`manifest.json` 沒設，每次都會向伺服器確認。Font Awesome 圖示直接吃 cdnjs 的完整套件，`fa-` class 可以照官方圖示庫直接用。

### 安全標頭與 CSP（`_headers` 的 `/*`）
所有頁面都帶 `Content-Security-Policy`、`X-Frame-Options: DENY`（後台不能被嵌入）、`Strict-Transport-Security`、`Permissions-Policy`（`geolocation=(self)` 給分店依距離篩選用；`microphone=(self)` 給語音搜尋用，只在首頁生效——`/admin`、`/admin.html`、`/403`、`/404`（`.html` 會被 308 轉址到不帶副檔名的網址，實際提供頁面的是不帶副檔名那個，所以兩種都要寫）另外用 `! Permissions-Policy` 把從 `/*` 繼承來的值整個拔掉、重新設回 `microphone=()`，因為這三頁完全沒有語音搜尋的程式碼，依最小權限原則收回來。**Cloudflare Pages 的 `_headers`是「所有符合的規則一起套用、同一個標頭重複出現會用逗號接起來」，不是比較精確的路徑會蓋掉籠統的路徑**，所以不能只加一個更窄的路徑區塊就以為會贏過 `/*`，一定要搭配 `!` 才有效，見「語音搜尋」一段）等標頭。CSP 的重點：
- **`script-src` 不含 `'unsafe-inline'`**：頁面裡不能再寫 inline `<script>` 或 `onclick=`/`onload=` 這類 inline 事件處理（會被擋、而且是靜默失效）。需要時放成外部檔（現有 `ga-init.js` 是 GA4 初始化，只有 `index.html` 載入，且必須同步載入；`theme-init.js` 是主題初始化，同樣只有 `index.html` 載入、必須同步載入；`css-async.js` 非阻塞載入 Font Awesome CSS，`index.html`/`admin.html` 都載入；`load-guard.js` 是載入保險，只有 `index.html` 載入）。`type="application/ld+json"` 不是可執行腳本，不受影響。
- `style-src` 保留 `'unsafe-inline'`（HTML 裡有大量 `style=` 屬性）。
- **新增任何外部來源（CDN、字型、分析服務、新的 API 網域）都要同步改 CSP**，否則在正式站被擋、本機看不出差別以外的問題；改完用本機 hosting 開發伺服器（會套用 `_headers`）載入頁面，看主控台有沒有 `violates the following Content Security Policy`。萬用字元 `*.example.com` **不包含** `example.com` 本身，要另外列（GA4 的 `analytics.google.com` 就是這樣漏掉過）。
- GA4 會打 `www.google.com.tw` 的受眾像素，所以 `img-src`/`connect-src` 有列這個在地化網域；站台只開放台灣 IP，不必列其他國家網域。
- `img-src` 另外加了 `blob:`：下載圖片功能在 iOS 會把產生的圖片以 `blob:` URL 顯示在預覽視窗（見 `docs/result-page-buttons.md` 的「iOS 下載」），沒有這個會被 CSP 擋掉、圖片顯示不出來（本機測試看得出來，`console` 會印 `violates the following Content Security Policy`）。
- 本機（localhost）載入時 Cloudflare Web Analytics beacon 會出現 CORS 錯誤，是因為 localhost 不是它登記的網域，跟 CSP 無關，可忽略。

### 後台登入
密碼是 `MANUAL_SCRAPE_TOKEN`，登入成功換發 7 天效期、簽章的 session token（存 `localStorage`，用 `X-Admin-Token` header 帶）。**登入失敗鎖定（同一 IP 連續輸錯 5 次鎖 15 分鐘）是非原子的 KV 讀後寫，擋不住同時送出的暴力猜測，使用者決定不修，所以 `MANUAL_SCRAPE_TOKEN` 必須維持長的隨機字串**；登出會在伺服器端作廢「現在以前簽發的全部」session；只有 `/verifyAdminToken` 明確回 401／403 才清掉存在 `localStorage` 的 session，被鎖定、網路錯誤、逾時、5xx 都保留。session 簽章金鑰見下面的 `ADMIN_SESSION_SECRET`。完整說明（鎖定與登出的細節、`admin.html` 登入框為什麼預設 `hidden`）見 [`docs/admin-and-stats.md`](docs/admin-and-stats.md)。

## Secrets

`worker/.dev.vars`（gitignore，不進版控）本機開發用，需要 `MANUAL_SCRAPE_TOKEN` / `QUERY_TOKEN_SECRET` / `VAPID_PRIVATE_KEY`，`TEAMS_WEBHOOK_URL` 與 `ADMIN_SESSION_SECRET` 選填。正式環境五個 secret 都用 `npx wrangler secret put <名稱>` 設定（`MANUAL_SCRAPE_TOKEN`、`QUERY_TOKEN_SECRET`、`VAPID_PRIVATE_KEY`、`ADMIN_SESSION_SECRET`、`TEAMS_WEBHOOK_URL`；`QUERY_TOKEN_SECRET` 沒設會讓 `/queryClasses` 變 500；`TEAMS_WEBHOOK_URL` 沒設則留言端點回 503、月度掃描與爬蟲失敗通知靜默略過）。secret 是 Worker 的執行期設定，Git 自動部署不會洗掉它們；wrangler 讀不出 secret 的值，只能覆寫。

`ADMIN_SESSION_SECRET`（選填但建議設，至少 32 字元的隨機字串，`npx wrangler secret put ADMIN_SESSION_SECRET`）：後台 session token 的簽章金鑰。沒設或少於 32 字元就退回舊做法——從 `MANUAL_SCRAPE_TOKEN` 做無鹽 SHA-256 衍生，session token 一旦外洩，攻擊者能離線猜登入密碼；設了獨立金鑰就沒有這個問題。**設定或更換它會讓目前所有後台登入失效**（要重新輸入密碼一次），因為兩種金鑰簽出來的 token 不通用。
