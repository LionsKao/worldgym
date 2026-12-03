# 課前推播提醒（PWA）

> CLAUDE.md 只留摘要與地雷；這份是現行完整說明。改 `sw.js`、`worker/src/reminders.js`、鈴鐺按鈕或提醒相關端點之前先讀。

課表頁需先加到主畫面成為 PWA 才顯示鈴鐺按鈕（`script.js` 的 `isPWAInstalled()` 判斷 `display-mode: standalone`；本機測試可在網址加 `?pwa=1` 繞過）。登記提醒流程：前端 `sw.js` 註冊 Service Worker 拿 Push 訂閱 → `/registerReminder` 存 D1 → worker cron 每 5 分鐘掃到期提醒 → `reminders.js` 用 VAPID 金鑰簽署推播內容送出 → `sw.js` 的 `push` 事件顯示通知。
課前幾分鐘由使用者在點鈴鐺跳出的小視窗選 30/60/90（前端 `script.js` 的 `REMIND_MINUTES_OPTIONS`、`index.html` 的 `remindLead` radio、後端 `reminders.js` 的 `REMIND_MINUTES_OPTIONS` 白名單三處要一致；`/registerReminder` 沒帶 `remindMinutes` 視為 30，帶了不在白名單回 400）。一堂課只有一個提醒時間：`buildReminderId` 不含分鐘數，重複登記是覆蓋；黃鈴鐺點一下直接取消，要改時間就取消後重登。`reminders.remindMinutes` 只給畫面顯示「課前 N 分鐘」用，**cron 發送只看 `remindAt`**。上次選的值存 localStorage `wg_remind_minutes`，只用來預選。
到期掃描 `dispatchDueReminders`：每筆推播有 10 秒逾時（`PUSH_TIMEOUT_MS`，一筆一筆依序送，卡住一筆後面全部等著）；處理完的提醒每 20 筆就刪一次、結束前再刪一次（`DELETE_CHUNK_SIZE`），**不要改回整輪送完才一次刪**——執行到一半被平台砍掉時，已經送出的會留在資料庫、被下一個 5 分鐘再送一次；課已經開始（`classAt` 早於現在，例如排程停擺後補跑）的直接丟掉不送。單次最多處理 `MAX_DISPATCH_PER_RUN`（800）筆、依 `remindAt` 由早到晚，沒處理到的留到下一輪；**不要拿掉 `LIMIT`**，不然到期筆數超過 subrequest 上限時，超過的會在執行被中斷後整批消失。前端取消與讀取清單（`cancelReminderRequest`、`fetchMyReminders`）一定要檢查 `res.ok`：`fetch` 遇到 429／500 也會正常 resolve，不檢查的話，取消失敗畫面卻顯示「已取消」（伺服器還留著、課前照樣收到通知），讀取失敗會被當成「沒有通知」而把清單與鈴鐺狀態清掉。

