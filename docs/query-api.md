# /queryClasses 防濫用與前端查詢流程

> CLAUDE.md 只留摘要與地雷；這份是現行完整設計。改 `/queryClasses`、`/issueToken`、`worker/src/queryClasses.js`，或前端查詢流程（`runSearchAndShowResults`、`init`）之前先讀。

`/queryClasses` 是匿名公開端點，做不到真正私有 API，只拉高濫用成本：

1. **流量限制**：每 IP 每 60 秒 20 次（`/queryClasses`）／10 次（`/issueToken`），優先走 `worker/wrangler.toml` 定義的 Cloudflare Workers 原生 `[[ratelimits]]` binding（`RL_5`／`RL_10`／`RL_20`／`RL_30`／`RL_60`，各等級獨立 `namespace_id`，呼叫 key 為 `${routeName}:${ipKey}`，在邊緣本機 <1ms 評估並背景同步）；若路由未對應 binding 則優雅退回 KV `QUERY_RATE_LIMIT` 分鐘計數，不 fail-open。全站每日額度（留言／語音）與後台登入失敗鎖定仍走 KV。
   - **「IP key」**：限流與登入失敗鎖定用的是 `worker/src/util.js` 的 `ipLimitKey()`，IPv4 原樣、**IPv6 只取前 64 位（/64）**——一般家用網路與手機拿到整段 /64，只用完整位址當 key 的話，攻擊者在段內換位址就能重置額度與鎖定；副作用是同一個 /64 底下的人共用額度（實務上是同一戶或同一支手機）。擁有 /56 以上整段的人仍可輪流換 /64，這是接受的限制。看不懂的 IPv6 格式會原樣回傳。
   - `fetch()` 把它算好放進 handler 的 `ipKey`，**限流與鎖定一律用 `ipKey`，不要拿 `ip` 當 key**；`ip`（完整位址）只給 `query_access_log` 寫存取紀錄用，報表才看得到真正來源。被限流的請求也會寫存取紀錄（報表要看被擋下的次數）。
   - **同源代理與邊緣快取**：正式站經 `functions/api/[[path]].js` 透過 Service Binding（`API -> worldgym-api`）零跳數轉發，前置執行 `isRequestAllowed`（維持海外爬蟲白名單）；公開唯讀 GET（`/filterOptions`、`/ads`、`/public*Stats`）另接 `caches.default` 5 分鐘邊緣共用快取，`POST /queryClasses` 與 `/filterOptions`／`/ads` 在 Worker isolate 內另有 5 分鐘記憶體快取（爬蟲或清孤兒分店後主動清空）。
2. **短效 HMAC token**：`GET /issueToken` 發 15 分鐘效期 token（payload 只有 `exp`，`QUERY_TOKEN_SECRET` 簽名）。`/queryClasses` 沒帶對 token 回 401（`token_invalid`／`token_expired`）。前端過期自動重拿 token 重試一次，使用者無感（見 `script.js` 的 query 流程）。收到 `token_expired` 要立刻丟掉快取的 token（裝置時鐘比伺服器慢時，客戶端會以為 token 沒過期），第一次重試就換新的。
3. **結果筆數上限**：`worker/src/queryClasses.js` 的 `RESULT_HARD_CAP = 600`（前端超過 `RESULT_COUNT_WARN_LIMIT = 250` 就整包不顯示，後端沒必要撈更多）。
4. **綁定參數**：D1 每個查詢最多 100 個綁定參數。`queryClasses` 把條件全綁進 SQL，分店要不要下推進 `IN` 子句（`branchPushedDown`），算的是「其他條件的參數 ＋ 分店數 ＋ 每個時間窗自己的參數（日期範圍、星期幾、指定日期、LIMIT）」是否在 `D1_PARAM_SAFETY_LIMIT` 內；**新增篩選條件要把它的參數數算進去**，漏算的話條件塞滿時會 500。比對白名單用 `Object.hasOwn`，不要用 `obj[key]`（會吃到 `constructor` 等原型鏈）。

## 前端查詢結果快取

`script.js` 的 `runScheduleQueryCached`：同一組條件 5 分鐘內重複查詢（查詢→返回→再查、點最愛、點老師名字）直接用上一次的結果，不打 `/queryClasses`，也不吃限流額度。

- **只存在頁面的 JS 記憶體、不寫 localStorage**——重新整理、關掉 PWA 就清空，隔了一段時間再回來（localStorage 會還原同一組篩選）超過存活時間也會真的重新要資料；課表一天只更新兩次，5 分鐘不會讓人看到過期資料。
- key 含台灣今天的日期（跨日要重查）與排序過的條件；只存成功且筆數 ≤ 250 的結果，失敗不存，最多 20 組。
- TTL 從「抓回來」起算，不要讓快取延長存活時間。
- `/trackSearch` 等統計打點不受快取影響（命中也照送，查詢次數統計照常）。
- **本機 SWR 快取（`/filterOptions` 24 小時、`/ads` 30 分鐘）**：回訪者在遮罩收掉前直接由 `localStorage` 同步渲染，背景刷新寫回快取給下次開頁用（當次不動 DOM 避免跳動，且 `/filterOptions` 背景刷新不帶 `cache: "no-cache"` 以重用 `<link rel="preload">`）；首次造訪 `/ads` 於收遮罩前最多等 `ADS_COLD_WAIT_MS`（150ms），逾時當次不中途插入防 CLS。

## 查詢流程的地雷（`script.js` 的 `runSearchAndShowResults`、`init`）

1. **查詢可能同時有兩個在跑**（連點兩位老師、查詢中點最愛）：每次查詢編號（`searchRunSeq`），過時的結果不能碰畫面、`finally` 只有最新的一次可以恢復查詢鈕；點老師時只要有任何一位在查詢就忽略；`searchTriggerSource` 在查詢開始時先記下，不受下一次查詢改掉。等待期間使用者離開了篩選頁（按「⋮」）也不能叫出結果頁。
2. **提示框定位用元素的位置，掛在隱藏元素上會跑到畫面外**：查詢鈕在結果頁時是隱藏的，所以提示的錨點要判斷（隱藏就改掛返回鍵）。
3. **`init()` 蓋著載入遮罩時等的每一步都要有上限**：`/filterOptions` 與 token 預熱是 `QUERY_GIVE_UP_AFTER_MS`、等已登記通知清單也是（晚到時用 `syncResultBellsToRegistered()` 補上已畫出來的鈴鐺；`preloadRegisteredReminders()` 會先查 `navigator.serviceWorker.getRegistration()`，尚無 active SW 直接返回，避免被延後至 `window.load` 的 SW 註冊拖住）、跨年煙火程式的載入是 `NEWYEAR_LOAD_TIMEOUT_MS`，不能因為網路卡住而一直蓋著；新增這類等待時比照辦理（用 `withTimeout`）。
   - **上限守住了，還是有 `script.js` 根本跑不起來的情況**（載入失敗、太舊的瀏覽器不認得 `?.`／`??` 而整支語法錯誤、頂層丟例外），此時 `init()` 不會執行、遮罩永遠不收，所以另有 `load-guard.js`（在 `common.js`、`script.js` 之前同步載入的外部小腳本）：遮罩蓋超過 `SLOW_MS`（10 秒），或 `script.js`／`common.js` 載入失敗或丟出錯誤時，在遮罩裡加一行說明與「重新整理」鈕。
   - 它**不移除遮罩**，提示是遮罩的子元素，`init()` 一收遮罩就跟著消失，所以慢但能用的人只會短暫看到。它的樣式用 inline style 自己寫、不靠 `style.css`（`style.css` 載入失敗時遮罩是一片空白），而且**不能用新語法**（它要在舊瀏覽器上也跑得動）。改遮罩的 id 或 `fade-out` 收法時要一起看它。
4. **會回 JSON 錯誤內容的端點一律用 `fetchJson`**（檢查 HTTP 狀態），不要 `fetch().then(r => r.json())`，不然限流與伺服器錯誤會被當成成功（`/filterOptions` 回 429 時，課程與老師區塊會變成空的、沒有錯誤提示）。
5. **`/issueToken` 的失敗要分開訊息**：429 丟 `QueryRateLimitedError`（「查詢太頻繁了」）、其他丟 `QueryHttpError`（「伺服器發生錯誤」），不要一律顯示成「網路連線異常」。
6. **提示框**：`showPillWarning`（按鈕上方的短提示）與標籤的完整內容提示（`showHoverTooltip`）共用同一個元素 `#pillWarnTooltip`，內容換掉時要清 `activeTooltipAnchor`（已在 `showPillWarning` 做掉），不然標籤提示開著時按別的鈕，新提示會被 `document` 的 click 處理器立刻收掉。**錨點在開著的 `<dialog>` 裡時，`showPillWarning` 會把 `#pillWarnTooltip` 移進那個 dialog**（`showModal()` 的內容在最上層，掛在 `body` 的提示會被蓋住看不到）；新的 modal 裡要用短提示不用另外處理，但提示的 `position:fixed` 不能被 modal 祖先的 `transform`／`filter` 影響。通知頁的浮層（隱私說明、QR code）走 `setupTogglePopover`，一次只開一個（按鈕的 click 有 `stopPropagation`，各浮層自己的「點外面收起」收不到彼此的點擊，所以互斥是它自己維護的）。
7. **首頁公開排行的 `load()` 要處理回應亂序**：只有最後一次的回應可以畫圖。
