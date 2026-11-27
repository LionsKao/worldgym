# 台灣 IP 限制與爬蟲例外

> CLAUDE.md 只留摘要與地雷；這份是現行完整說明。改 `functions/_middleware.js`、`worker/src/crawlers.js`、`worker/src/index.js` 開頭的存取判斷、`403.html`，或 `index.html` 的 Search Console 驗證 meta 之前先讀。

Pages（`functions/_middleware.js`）與 Worker（`worker/src/index.js` 開頭）都只放行台灣 IP（`cf.country` 沒值，如本機開發，一律放行）。已知搜尋引擎/AI 爬蟲（Googlebot、GPTBot、ClaudeBot、Claude-User 等，UA 清單 `CRAWLER_UA_PATTERN`）例外：
- Pages：整個站都放行（robots.txt / sitemap.xml / llms.txt 一律放行，不看 UA 也不看 IP；llms.txt 是給各家 AI 讀的，AI 的 UA 追不完，擋了沒意義）。
- Worker：只放行唯讀的 `GET /filterOptions`、`GET /issueToken`、`POST /queryClasses`（含這三個路徑的 `OPTIONS` preflight），其餘端點（打點、後台、統計、推播登記、留言…）對海外爬蟲一律 403，避免爬蟲渲染頁面時污染統計。判斷邏輯在 `worker/src/crawlers.js` 的 `isRequestAllowed`，token 與每 IP 流量限制照舊，沒有為爬蟲另開後門。
- **`CRAWLER_UA_PATTERN` 只有一份，在 `worker/src/crawlers.js`**，`functions/_middleware.js` 直接 import 它（`functions/` 本來就會 import `worker/src/` 的檔案，Pages 打包時一起包進去），要增減爬蟲只改那一處。
- UA 只能用來決定「放不放行」，不可以依 UA 回傳不同內容（cloaking）。
- **Search Console 擁有權靠 `index.html` `<head>` 裡的 `<meta name="google-site-verification">` 維持，不能刪**（Google 會定期複查，找不到就失去擁有權）；複查的 UA `Google-Site-Verification` 從海外機房來，必須留在 `CRAWLER_UA_PATTERN` 裡，不然會被 403。**不要改回靠 Google Analytics 驗證**：gtag 在外部檔 `ga-init.js`，HTML 原始碼裡找不到。
- **被擋時的回應（Pages）**：瀏覽器開頁面（GET 且 Accept 含 text/html）回帶樣式的 403 頁（根目錄 `403.html`，仿 `404.html`，由 `_middleware.js` 的 `forbiddenResponse()` 從 `env.ASSETS` 讀 `/403`——Pages 會把 `/403.html` 308 轉址到 `/403`，所以要請 `/403`；回應帶 `Cache-Control: no-store`、`X-Robots-Tag: noindex`），其餘請求（腳本、API、HEAD）仍是純文字 `Forbidden`，讀不到 `403.html` 也退回純文字。海外使用者的瀏覽器要靠 `style.css` 才有樣式，所以 `/style.css` 在 `PUBLIC_ASSET_PATHS` 裡不受 IP 限制（它本來就是公開檔案）；其他資源（script.js、icons）照舊擋。Worker API 的 403 還是純文字（給程式讀的，不需要頁面）。

