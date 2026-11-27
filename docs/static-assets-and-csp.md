# 靜態資源快取、安全標頭與 CSP

> CLAUDE.md 只留摘要與地雷；這份是現行完整說明。改任何 CSS／JS／icon，或新增外部來源（CDN、字型、分析服務、API 網域）之前先讀。

## 靜態資源快取與 `?v=` 版號

**CSS、JS、icon 一律走 `_headers` 快取 30 天（`max-age=2592000`，不加 `immutable`，所以按重新整理仍會向伺服器確認）**：`style.css`、`script.js`、`common.js`、`admin.js`、`ga-init.js`、`theme-init.js`、`css-async.js`、`load-guard.js`、`voice-search.js`、`vendor/*`、`icons/*`、`favicon.ico`。這套做法的前提是**所有引用處都帶 `?v=` 版號**，而且**內容改了就一定要把引用它的地方的版號加一**，否則使用者最久一個月看到舊的——改 JS／CSS／icon 時別忘了（版號的現值以實際檔案與 `check:versions` 為準，這份文件不記數字，記了下次改檔就過時）：
- `style.css`：`index.html`、`admin.html`、`403.html`、`404.html` 四頁**要用同一個版號**。
- `script.js`（只有 `index.html`）、`admin.js`（只有 `admin.html`）、`common.js`（兩頁都引用，都要排在自己的 script 之前，改了要兩個檔案裡的 `common.js?v=` 一起更新）。
- `ga-init.js`、`theme-init.js`、`css-async.js`、`load-guard.js`、`vendor/chart.umd.min.js`（`admin.html`，以及 `script.js` 的 `loadChartJs()`）、`vendor/html2canvas.min.js`（`script.js` 的 `loadHtml2Canvas()`）：都帶 `?v=`。`voice-search.js`（`script.js` 的 `loadVoiceSearch()`）、`newyear-fireworks.js`（`script.js` 的 `loadNewYearFireworks`，只在跨年期間載入）也一樣。改了這些檔案就把版號往上加——`check:versions` 兩種載入寫法都認得：`script.src = "..."`／`link.href = "..."` 賦值，以及 `createVendorScriptLoader(url, ...)` 傳字面字串當參數（`worker/scripts/check-versions.mjs` 的 `SOURCES`）。
- `icons/*`：`index.html`（`og:image`、`twitter:image`、`apple-touch-icon`、QR code）、`manifest.json`、`sw.js`（通知圖示）都帶 `?v=`，換圖就一起加。
- 改完跑 `cd worker && npm run check:versions -- --base=origin/main`，它會抓「引用沒帶版號、各處版號不一致、內容改了版號沒加」。
- 例外：`sw.js` 不長快取（Service Worker 本身要能隨時更新）；`favicon.ico` 是瀏覽器自己隱含請求的，沒辦法帶版號（換 favicon 最久一個月才會更新）；HTML、`manifest.json` 沒設，每次都會向伺服器確認。Font Awesome 圖示直接吃 cdnjs 的完整套件，`fa-` class 可以照官方圖示庫直接用。

## 安全標頭與 CSP（`_headers` 的 `/*`）

所有頁面都帶 `Content-Security-Policy`、`X-Frame-Options: DENY`（後台不能被嵌入）、`Strict-Transport-Security`、`Permissions-Policy`（`geolocation=(self)` 給分店依距離篩選用；`microphone=(self)` 給語音搜尋用，只在首頁生效——`/admin`、`/admin.html`、`/403`、`/404`（`.html` 會被 308 轉址到不帶副檔名的網址，實際提供頁面的是不帶副檔名那個，所以兩種都要寫）另外用 `! Permissions-Policy` 把從 `/*` 繼承來的值整個拔掉、重新設回 `microphone=()`，因為這三頁完全沒有語音搜尋的程式碼，依最小權限原則收回來。**Cloudflare Pages 的 `_headers`是「所有符合的規則一起套用、同一個標頭重複出現會用逗號接起來」，不是比較精確的路徑會蓋掉籠統的路徑**，所以不能只加一個更窄的路徑區塊就以為會贏過 `/*`，一定要搭配 `!` 才有效，見「語音搜尋」一段）等標頭。CSP 的重點：
- **`script-src` 不含 `'unsafe-inline'`**：頁面裡不能再寫 inline `<script>` 或 `onclick=`/`onload=` 這類 inline 事件處理（會被擋、而且是靜默失效）。需要時放成外部檔（現有 `ga-init.js` 是 GA4 初始化，只有 `index.html` 載入，且必須同步載入；`theme-init.js` 是主題初始化，同樣只有 `index.html` 載入、必須同步載入；`css-async.js` 非阻塞載入 Font Awesome CSS，`index.html`/`admin.html` 都載入；`load-guard.js` 是載入保險，只有 `index.html` 載入）。`type="application/ld+json"` 不是可執行腳本，不受影響。
- `style-src` 保留 `'unsafe-inline'`（HTML 裡有大量 `style=` 屬性）。
- **新增任何外部來源（CDN、字型、分析服務、新的 API 網域）都要同步改 CSP**，否則在正式站被擋、本機看不出差別以外的問題；改完用本機 hosting 開發伺服器（會套用 `_headers`）載入頁面，看主控台有沒有 `violates the following Content Security Policy`。萬用字元 `*.example.com` **不包含** `example.com` 本身，要另外列（例如 GA4 的 `analytics.google.com`）。
- GA4 會打 `www.google.com.tw` 的受眾像素，所以 `img-src`/`connect-src` 有列這個在地化網域；站台只開放台灣 IP，不必列其他國家網域。
- `img-src` 另外加了 `blob:`：下載圖片功能在 iOS 會把產生的圖片以 `blob:` URL 顯示在預覽視窗（見 `docs/result-page-buttons.md` 的「iOS 下載」），沒有這個會被 CSP 擋掉、圖片顯示不出來（本機測試看得出來，`console` 會印 `violates the following Content Security Policy`）。
- 本機（localhost）載入時 Cloudflare Web Analytics beacon 會出現 CORS 錯誤，是因為 localhost 不是它登記的網域，跟 CSP 無關，可忽略。
