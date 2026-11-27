# 伺服器端注入課表（SSR）與動態 sitemap／llms.txt

> CLAUDE.md 只留摘要與地雷；這份是現行完整設計。改 `functions/` 底下任何檔案之前先讀。

目的：讓不執行 JS 的爬蟲（多數 AI 爬蟲）也讀得到單一分店課表。

## 注入條件

`functions/index.js` 只處理 `/`：網址正規化後剛好是「單一分店 + `room=1`」（`branch` 可寫短代碼或 slug；`utm_*`／`pwa`／`fbclid`／`gclid` 會忽略）且該分店在注入清單裡，才查 D1 並用 HTMLRewriter 改寫回傳的 `index.html`；其餘網址（無參數、多分店、有 day／time／course／teacher、不在注入清單）一律 `context.next()` 原樣放行，不查 D1，canonical 維持靜態 HTML 的 `/`。

- 注入清單：`functions/_lib/ssrConfig.js` 的 `SSR_BRANCH_SLUGS`，直接取 `worker/src/branches-seed.js` 的全部分店（新增分店自動納入）；想縮小範圍就改成明確的 slug 陣列。
- 查不到團體課表的分店會退回原頁，不會回錯誤。回應標頭 `X-SSR-Status`：`hit`／`miss` 是有注入，`no-data`／`too-many`／`no-fixed`／`error` 是退回原頁的原因（error 不帶例外訊息，詳細內容看 Pages 的 log）。要用 GET，HEAD 不會經過這個 Function。
- 資料來源：Pages 專案綁 D1（binding 名 `DB`，**在 Cloudflare Dashboard → worldgym → Settings → Bindings 設定，不在版控裡**，改完要重新部署才生效），直接 `import` `worker/src/queryClasses.js`，所以內容與前端查詢（`/queryClasses`）同源。注入「本週固定課表」，不含代課（代課帶日期、很快過期）。
- 注入內容放在 `#loadingOverlay` 裡（`.visually-hidden`）：overlay 是不透明全螢幕載入遮罩，`init()` 結束時整個 `remove()`，區塊跟著消失，所以使用者畫面不變、`script.js` 不用改。同時改寫 `<title>`、description、og／twitter、canonical（slug 版）與 JSON-LD。課程／老師名稱一律 HTML 跳脫。
- 本機測試：`wrangler pages dev . --compatibility-date=2026-08-11 --d1 DB=<database_id> --persist-to <dir>`；本機 D1 是空的，要先匯入資料。

## 快取

- 查 D1 的結果（片段，含 `scrapedAt`）用 Cache API 快取 30 分鐘，不快取整份 HTML。
- 「沒資料／太多／沒固定班」這三種短時間不會變的結果也快取 5 分鐘（存 `{ none: 狀態 }`），不然沒課表的分店網址被連續打時每次都重查 D1。D1 逾時或出錯（`error`）不快取。
- 讀到格式不認得的快取（不是 `blockHtml` 字串，也不是 `none`）當作沒命中：HTMLRewriter 邊串流邊執行，壞掉的片段會讓整頁在回應送出後才失敗。讀取時容忍沒有 `scrapedAt` 欄位（缺的話 JSON-LD 就不輸出 `dateModified`）。
- key 由 `functions/_lib/util.js` 的 `cacheRequest()` 產生（`/_ssr/v2/{slug}`、`/_ssr/v2/sitemap`、`/_ssr/v2/llms`），**版號只在那裡改一處**；快取內容格式有變就升版，避免跟舊格式混用。sitemap 與 llms.txt 共用 `cachedTextResponse()` 的「快取→產生→快取」流程。
- D1 逾時（1.5 秒）、查不到、超過 250 筆、出錯都退回原頁，不回錯誤頁。

## 動態 sitemap

`functions/sitemap.xml.js`（邏輯在 `functions/_lib/sitemap.js`）處理 `/sitemap.xml`：

- 只列「近 7 天真的有團體教室固定班」的分店（跟注入條件一致，列出來的網址一定查得到內容），加首頁。查詢與過濾在 `functions/_lib/scheduleBranches.js` 的 `getBranchesWithSchedule()`（與 llms.txt 共用，排序依短代碼，`<loc>` 用 slug 網址），`lastmod` 取該分店最新的 `scrapedAt` 日期。新分店有資料自動出現、沒資料自動消失，不用手動維護。
- 任何失敗（沒有 D1 綁定、逾時、查無資料）會 `context.next()` 退回根目錄的靜態 `sitemap.xml`，所以**靜態檔要留著當備援**，內容只是備援用，不必常更新。
- sitemap 放進 XML 時要把 `&` 跳脫成 `&amp;`。
- **暫時的診斷檔 `/sitemap-static.xml`**：Search Console 對 `/sitemap.xml` 顯示「無法讀取」，為了分辨是動態 Function 的問題還是 Google 那邊的問題，另放一份靜態快照（根目錄 `sitemap-static.xml`，內容是某次動態 sitemap 的輸出，不會更新），並列在 `_middleware.js` 的 `PUBLIC_CRAWLER_PATHS`（不放行的話海外抓取會被 403，就測不出東西）。**Search Console 的 `sitemap.xml` 顯示「成功」後，把這個檔與 `PUBLIC_CRAWLER_PATHS` 裡那一項刪掉，並從 Search Console 移除這份 sitemap**（那一步由維護者在 Search Console 自己做），不要留成長期維護的第二份 sitemap。

## 分店網址：一律用 slug

給爬蟲與 AI 看的分店網址一律用 slug（`/?branch=taipei-daan&room=1`）：canonical、og:url、動態／靜態 sitemap、llms.txt、JSON-LD 都是，由 `functions/_lib/branchUrl.js` 的 `branchPageUrl()` 統一產生（不要各自拼網址；slug 不符 `/^[a-z0-9-]+$/` 才退回短代碼）。

**短代碼只保留給前端的分享網址（`script.js` 的 `buildShareUrl`）與舊連結相容**：解析端 `resolveSsrTarget` 兩種寫法都收，且兩種寫法得到的 canonical 都是 slug 版。短代碼＝`worker/src/branches-seed.js` 陣列位置，跟 `script.js` 的 `BRANCH_SLUG_ORDER` 同一個順序，**兩邊順序必須一致、只能往後附加，不能插入或調換**（順序一變，舊的短代碼分享網址就會指到別間分店；改完用 `npm run check:branches -- --base=origin/main` 檢查）。我的最愛存的是 slug，不受影響。

## 分店頁專屬 JSON-LD

`rewriteHtml()` 把頁面上第一個 `application/ld+json` 換成 `buildBranchJsonLd()` 的輸出（其餘的移除，確保只剩一個）：

- `@graph` 只有 WebSite（原樣沿用首頁那個節點，要跟 `index.html` 一致；程式端是 `ssrBranch.js` 的 `WEBSITE_NODE`）加一個 WebPage（`@id`／`url` 是 slug 版 canonical，`name`／`description` 與 title／meta 共用 `buildBranchMeta()` 同一份來源，`dateModified` 沿用台灣時間的 `scrapedAt`）。
- 輸出時 `<` 跳脫成 `<`（JSON 裡等同 `<`，避免分店名稱含 `</script>` 破壞 HTML）。產生失敗就沿用首頁的。
- **刻意只用 WebPage、不輸出 ExerciseGym／LocalBusiness／SportsActivityLocation／Event／Course／ItemList／BreadcrumbList，也不輸出地址、電話、座標、評分**：課表區塊是視覺隱藏的，Google 規定結構化資料要與可見內容相符；而且本站是非官方工具，不能替真實的健身房建立實體。首頁的 WebApplication 節點也不放進分店頁。
- 所有 UA 拿到的 JSON-LD 完全相同。

## 動態 llms.txt

`functions/llms.txt.js`（邏輯在 `functions/_lib/llms.js`）＝根目錄靜態 `llms.txt` 的內容（取自 `env.ASSETS`，文字只有一份）＋ `## 分店課表` 索引（`- [名稱 分店（地區）團體課表](slug 網址)`，順序與 sitemap 相同）。連結文字會跳脫 Markdown 特殊字元（`\`、`[`、`]`）。任何失敗（沒有 D1／ASSETS 綁定、逾時、查無分店、例外）`context.next()` 退回靜態 `llms.txt`，所以**靜態檔要留著當備援**（它不列分店）。

- **刻意不列出**：任何 API 端點、後台（/admin）、GitHub、Worker 網址、技術架構或爬取機制；更新頻率只寫「每日更新」。
- **要寫明「非官方」、資料來源與「僅開放台灣地區使用」**，讓 AI 引用時立場與來源正確。
- 所有請求（不分 UA）內容相同。

## 網站名稱與標題

- 首頁 `<title>`／`og:title`／`twitter:title` 是「💪 WG課表查詢｜World Gym 世界健身課表」（熱門搜尋詞多含 world gym、世界健身）；`og:site_name` 是「💪 WG課表查詢」；JSON-LD 的 `name` 是「WG課表查詢」（沒有 emoji，`alternateName` 是 `worldgym.pages.dev`）；分店頁標題後綴是「｜WG課表查詢」（**不加 emoji**）。首頁與分店頁的 WebSite 節點要一致（`index.html` 與 `functions/_lib/ssrBranch.js` 的 `WEBSITE_NODE`）。
- **不能動**：`apple-mobile-web-app-title` 與 `manifest.json` 的 `short_name` 必須維持四個字「課表查詢」（見 CLAUDE.md）。`manifest.json` 的 `name` 是「World Gym 課表查詢」。
- 仍沿用舊名稱、沒有統一成「WG課表查詢」的地方：`llms.txt`（第 1、9 行）、`index.html` 的隱藏說明文字與 h1 隱藏前綴「World Gym（WG）」、`sw.js` 推播預設標題。
