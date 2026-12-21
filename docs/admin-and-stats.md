# 後台報表、首頁公開排行與後台登入

> CLAUDE.md 只留摘要與地雷；這份是現行完整設計。改 `admin.js`、`/xxxStats` 端點、任何打點端點或後台登入之前先讀。

## 後台報表

- `admin.html` 有廣告報表面板與一張 IP 存取紀錄表。最愛、提醒、語音三份報表已搬到首頁（見下面「首頁公開排行」），後台不再有。折線圖用 `common.js` 的 `createLineChart()`（一或兩條線；`updateLineChart()` 換資料）。
- **Y 軸上限由 `niceAxisMax()` 決定**（4 等分、每格是整數），不要改回讓 Chart.js 自己算：左右軸固定 `ticks.count: 5` 才能對齊格線，但數值很小時自動算出的小數刻度四捨五入後會變成「0 0 1 1 1」這種重複標籤。
- 重抓與清除孤兒資料同一時間只跑一個（`runAction` 的 `actionRunning`，跑的時候兩顆按鈕鎖住），不然終端機輸出會混在一起，Worker 端還會同時跑兩輪爬蟲。
- 後台的「上架中」跟 Worker 的 `/ads` 一樣比到時與分，不是只比日期。
- 年／月選單是自製的 `.custom-select` 元件（`enhanceCustomSelect()`），跟 admin 的廣告篩選下拉共用同一套慣例。

## 首頁公開排行

- 首頁「通知」分頁下方有查詢量趨勢與老師／課程／分店查詢次數排行，端點是 `/publicSearchStats`、`/publicTeacherStats`、`/publicCourseStats`、`/publicBranchStats`。**不驗證 token**，因為這些是課表本身的公開資訊。前端由 `script.js` 的 `setupPublicRankingStats()` 畫圖：分店與課程只顯示前 10 名，老師顯示後端回傳的前 15 名（上限在 `rankingHandler` 的 `limit`）。老師／課程／分店三個排行端點共用 `rankingHandler()`。
- **最愛、提醒、語音三份報表也在首頁**（`/publicFavoriteStats`、`/publicReminderStats`、`/publicVoiceStats`，不驗證 token，同一套 `cachedStats()`＋`jsonCached()` 快取，並列在 `functions/api/[[path]].js` 的 `NO_QUERY_CACHE_PATHS`）。最愛與語音是三個點頁面老師排行下面的兩張卡片（標題只有「折線圖＋愛心／麥克風」兩個圖示），提醒併在頁面最上面的提醒區塊（`#reminderView`）裡、接在提醒清單下面；前端都由 `script.js` 的 `setupPublicTrendCard()` 畫圖，區塊進入畫面才載入。**語音報表刻意完整公開**：含今日額度（N／每日上限）、出錯與撞到上限的次數；不想公開額度與出錯資訊時，要在 `/publicVoiceStats` 回傳前裁掉並同步精簡 `script.js` 的語音 render。摘要數字的樣式是 `style.css` 的 `.stats-*`（`.stats-summary` 的 `min-height` 預留載入後的高度，避免圖表被推開）。
- **快取兩層，改這幾個端點別繞過**：每次要合併整個月的事件明細（合計約 13～17 萬列讀取），而 API 走 workers.dev、邊緣不替 Worker 做共用快取，所以除了瀏覽器端的 `Cache-Control`（5 分鐘），Worker 還用 `cachedStats()` 在 isolate 記憶體再快取 5 分鐘，排行與趨勢最多晚約 10 分鐘更新。`cachedStats()` 的 key 含端點與年月、最多 512 筆；年月先驗證（今年往前 10 年內、月份 01–12，不合回 400），可能的 key 只有約 360 個，亂填洗不掉快取；滿了丟最舊的、只快取成功結果。

## 新增端點與報表面板

- **新增端點只要在 `worker/src/index.js` 的 `ROUTES` 表加一列**（key 是 `"METHOD /path"`）：`limit` 是每 IP 每分鐘上限、後台端點加 `admin: true`、要帶 `/issueToken` 短效 token 的端點加 `queryToken: true`（目前是 `/queryClasses` 與 `/transcribeVoice`）、`handler`。限流（KV key 前綴＝路徑名）、後台 session 驗證、`X-Query-Token` 驗證（沒帶對回 401）、429／403／404／500 都由 `fetch()` 統一處理，handler 只寫業務邏輯。
- 新增報表面板的模式：Worker 開打點端點（`/trackXxx`，同一次查詢動作會一起寫入的就併進批次端點，如 `/trackSearchEvents`）加 `/xxxStats` 讀取端點（公開的用 `/publicXxxStats`，後台的要驗證 session token）、新增對應 D1 table（含 migration）、前端在對應動作打點。
- 每 IP 每分鐘限流與「全站每日額度」共用同一個 KV 計數器 `takeKvQuota()`（非原子，爆量時可能少算，只能當大致的上限）。每日額度有語音 `VOICE_DAILY_LIMIT`（2000）與留言 `MESSAGE_DAILY_LIMIT`（50）兩個，都走 `takeDailyBudget(env, ctx, 前綴, 上限)`，用台灣日期當 key（`voice-daily:<日期>`、`message-daily:<日期>`）。留言用完回 429 `message_daily_limit`，前端顯示「今天的留言額度已滿」。**留言端點刻意不檢查 Origin**：別的網站的瀏覽器會先被 CORS preflight 擋掉，非瀏覽器的腳本能偽造 Origin，檢查沒有用。

## 公開打點端點要驗證內容

不能什麼字串都收。`/trackSearchEvents` 的名稱會原封不動出現在首頁公開排行榜，所以：

- 分店名稱必須在 `branches-seed.js` 裡（跟前端分店 pill 文字一致）；老師與課程名稱必須在 `meta_filter_options`（前端選項的來源，isolate 內快取 5 分鐘）；不在名單的值靜默丟掉。新增會顯示在公開頁面上的打點時照這個原則做。
- 名稱清單先去重再收（一次請求不能替同一位老師灌 20 次）。
- 數字與大小也要限制：`/trackSearch` 的 `resultCount` 上限 1200（超過視為無效、記 0；沒有上限的話，幾千次灌大數字就能讓 SQLite 的 `SUM()` 整數溢位，公開趨勢圖與每月壓縮會一起壞掉）。
- `clientId` 必須是 UUID 格式，一律轉小寫（`/trackFavorite`）。
- 所有 JSON body 上限 32KB（`readJson`／`readBodyText`，超過回 413）。`readJson` 一律回物件——壞 JSON、空內容、null／數字／字串都當成 `{}`，handler 直接讀 `body.x`，不要再寫 `body || {}`。
- `/registerReminder` 的分店 slug 必須在 seed 裡、各欄位有長度上限、`pushSubscription` 只存 endpoint／金鑰／expirationTime 三個欄位。

## 後台登入

- **密碼與 session**：密碼是 `MANUAL_SCRAPE_TOKEN`（沒設或是空字串時登入一律拒絕；它跟 `ADMIN_SESSION_SECRET` 都沒設時，session 簽發與驗證會丟錯、回 500，不會退回可預測的金鑰）。登入成功換發 7 天效期、簽章的 session token（存 `localStorage`，用 `X-Admin-Token` header 帶）；只有 `/verifyAdminToken` 收原始密碼，其餘後台端點只認 session token。session 一律用固定效期簽發，不要讓某張有不同效期（登出作廢要靠它從 `exp` 推回簽發時間）。簽章金鑰見 CLAUDE.md 的 `ADMIN_SESSION_SECRET`。
- **登入失敗鎖定**：同一 IP 連續輸錯 5 次鎖 15 分鐘（KV key `admin-fail:<IP key>`，TTL 到期自動解除；IPv6 以 /64 為單位，key 是 `2001:db8:1:2::` 這種前 64 位的形式）。鎖定期間連正確密碼也會被拒（回 423、畫面顯示「嘗試次數過多，已暫時鎖定」）。排查可用 `wrangler kv key get "admin-fail:<IP key>" --namespace-id <QUERY_RATE_LIMIT 的 id> --remote` 看計數，不要為了「測試登入」刻意輸錯。
- **已知限制**：計數是非原子的 KV 讀後寫，同一瞬間送出的平行猜測會在計數更新前全部通過，所以鎖定擋不住「同時送出很多次」的暴力破解。後台密碼 `MANUAL_SCRAPE_TOKEN` 必須維持長的隨機字串，那才是真正的防線（根本解法要 D1 表或 Durable Object，目前沒有）。
- **登出會在伺服器端作廢 session**：「返回並登出」先打 `POST /adminLogout`（要帶有效 session），Worker 在 KV 記下 `admin-session-revoked-before`＝當下時間（TTL 7 天＋1 小時，過了舊 token 本來就全過期），之後**簽發時間不晚於這個時間的 session 一律拒絕**（簽發時間用 `exp − ADMIN_SESSION_TTL_MS` 推回來，token 格式沒變）。
  - **作廢的是「現在以前簽發的全部」、不只送來登出的那張**：每次開後台都會換發新 token、舊的不會失效，只作廢一張擋不住「早先被複製走的那張」；代價是在任何一台裝置登出，其他裝置也要重新輸入密碼。
  - 有效 token 每個請求多讀一次 KV（亂送的 token 不會碰到 KV）；KV 全球傳播最久約一分鐘。前端 `logoutAndLeave()` 最多等 3 秒，通知失敗（斷線、逾時）也照常清本機 token 並離開，代價是伺服器端 session 撐到自己過期（最久 7 天）。要立刻作廢全部（例如懷疑密碼外洩）是更換 `MANUAL_SCRAPE_TOKEN` 與 `ADMIN_SESSION_SECRET`。
- **登入框顯示時機**：`admin.html` 的登入框（`#adminLoginOverlay`）是原生 `<dialog>`，預設關閉；登入頁的返回鈕在 HTML 裡預設 `hidden`，而且**放在 dialog 裡**（`showModal()` 會讓 dialog 以外的東西 inert 並蓋在上面，放外面就點不到）。只有 `admin.js` 的 `initAuth()` 判斷需要登入才開——已登入的人開後台要等 `/verifyAdminToken` 回應，預設開著的話會先閃一下登入框再消失。
  - 驗證超過 `LOGIN_REVEAL_AFTER_MS`（3 秒）還沒回應，就先亮出登入框（不然網路慢時是一片空白、無法登入），之後驗證成功仍會自動換成後台。
  - `showLoginOverlay()` 用 `openModal()` 開，已經開著時是 no-op（不會清掉使用者打到一半的密碼）；`adminEntered` 讓遲到的驗證結果不會蓋掉等待期間手動登入的人。登入框是進後台的關卡：攔下 `cancel`（Esc）不讓它關；連按 Esc 在部分瀏覽器仍會關，所以 `close` 事件裡若後台還沒顯示就再開回來（`showAdminPage()` 先顯示後台再 `close()`，不會誤開）。
- **只有 `/verifyAdminToken` 明確回 401／403（`verifyToken()` 的 `{ invalid: true }`）才清掉 `localStorage` 的 session**；423 被鎖定、網路錯誤、逾時、5xx 都保留它（session 可能還有效，鎖定解除或網路恢復後重開就能自動登入），不要改成「任何失敗都清掉」。登入失敗的訊息也要分開：只有 401／403 顯示「密碼錯誤」，其他顯示「伺服器暫時無法驗證，請稍後再試」。
