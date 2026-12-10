# 靜態資源快取、安全標頭與 CSP

> CLAUDE.md 只留摘要與地雷；這份是現行完整說明。改任何 CSS／JS／icon，或新增外部來源（CDN、字型、分析服務、API 網域）之前先讀。

## 靜態資源快取與 `?v=` 版號

**CSS、JS、icon 一律走 `_headers` 快取 30 天（`max-age=2592000`，不加 `immutable`，所以按重新整理仍會向伺服器確認）**：`style.css`、`fa-icons.css`、`script.js`、`common.js`、`admin.js`、`theme-init.js`、`css-async.js`、`load-guard.js`、`voice-search.js`、`newyear-fireworks.js`、`vendor/*`、`icons/*`、`favicon.ico`。所有引用處都帶 `?v=` 版號，**內容改了就一定要把所有引用處的版號加一**（版號現值以實際檔案與 `check:versions` 為準，文件不記數字）：

- `style.css`：`index.html`、`admin.html`、`403.html`、`404.html` 四頁**要用同一個版號**（`403.html`、`404.html` 用根相對路徑 `/style.css?v=` 以相容巢狀 404 路徑）。
- `fa-icons.css`：本地精簡版 Font Awesome 6.5.2 Free Solid 圖示表（僅收全站實際用到的 75 顆原版 SVG，以 `.fa-solid::before` + CSS `mask-image` 繪製，`-webkit-mask-*` 用 longhand 相容 Safari 15.0–15.3；新增未收錄的 `fa-*` 圖示時需補進這份表並加版號）。`index.html`、`admin.html`、`404.html`（根相對路徑 `/fa-icons.css?v=`）共用同版號，`403.html` 無圖示不載入。
- `script.js`（只有 `index.html`）、`admin.js`（只有 `admin.html`）、`common.js`（兩頁都引用，改了兩邊版號一起更新）；三頁底部腳本均帶 `defer` 保持順序且不阻塞渲染。
- `theme-init.js`、`css-async.js`、`load-guard.js`、`vendor/chart.umd.min.js`、`vendor/html2canvas.min.js`、`voice-search.js`、`newyear-fireworks.js`、`icons/*`（含 `manifest.json`、`sw.js`）均帶 `?v=`。`check:versions` 認得 HTML 屬性（含前導 `/`）、`script.src`／`link.href` 賦值與 `createVendorScriptLoader(...)` 字面字串參數。
- 改完跑 `cd worker && npm run check:versions -- --base=origin/main`（檢查缺版號、跨頁不一致、改檔忘記加版號）。發佈前另跑 `cd worker && npm run build:pages` 以 esbuild 壓縮自寫 JS／CSS（含 `fa-icons.css`）至 `dist/`。
- 例外：`sw.js` 不長快取（Service Worker 要能隨時更新）；`favicon.ico` 是瀏覽器隱含請求無法帶版號；HTML、`manifest.json` 每次向伺服器確認。

## 安全標頭與 CSP（`_headers` 的 `/*`）

所有頁面都帶 `Content-Security-Policy`、`X-Frame-Options: DENY`、`Strict-Transport-Security`、`Permissions-Policy`（`geolocation=(self)`；`microphone=(self)` 只給首頁，`/admin`、`/admin.html`、`/403`、`/403.html`、`/404`、`/404.html` 均先用 `! Permissions-Policy` 拔掉繼承值再重設 `microphone=()`——**Cloudflare Pages 的 `_headers` 是所有符合規則一起套用、同名標頭用逗號串接，不是精確路徑覆寫籠統路徑**）。CSP 重點：

- **`script-src` 不含 `'unsafe-inline'`**：頁面不能寫 inline `<script>` 或 `onclick=`／`onload=`（會靜默失效）。需獨立外部檔的啟動腳本：`theme-init.js`（`index.html` `<head>` 同步套用深色主題與啟用預載樣式表）、`css-async.js`（`admin.html` 非阻塞載入 Google Fonts）、`load-guard.js`（`index.html` 載入保險）；GA4 初始化已併入 `script.js`。`type="application/ld+json"` 不受影響。
- `style-src` 保留 `'unsafe-inline'`（HTML 有大量 `style=` 屬性），`style-src` 與 `font-src` 僅放行 Google Fonts（已移除 `cdnjs.cloudflare.com`）。
- **新增任何外部來源（CDN、字型、分析服務、API 網域）都要同步改 CSP**，改完用本機 hosting 開發伺服器檢查主控台有無 CSP 違規；萬用字元 `*.example.com` 不含 `example.com` 本身要另外列。
- `img-src` 含 `data:`（支援 `fa-icons.css` 的 SVG data URI 與 favicon）與 `blob:`（iOS 下載圖片預覽視窗），並含 GA4 所需的 `www.google.com.tw` 等網域。
- 本機（localhost）載入時 Cloudflare Web Analytics beacon 會出現 CORS 錯誤，與 CSP 無關，可忽略。
