# 已知限制與刻意行為

> 做 code review、健康檢查、或收到外部審查報告時，**先對照這份**：這裡的項目都已經查證過，是目前行為的一部分（刻意的設計，或已知且接受的限制），不是漏掉的 bug。要重新評估需要新的證據（例如流量暴增、改了方案、真的有人回報）。外部 AI 稽核報告的結論別直接採信，先對程式碼與正式數據查證。
> repo 是公開的，這裡不放密鑰。新增項目時：一行寫「現在是怎樣」加「為什麼這樣」，不寫日期與誰決定的。

## 查詢與篩選

- **只選星期（或時間、教室、課程）、不選分店或老師時，查詢鈕與「加到最愛」都不解鎖**：只選星期查出的課程會超過結果上限（前端 `RESULT_COUNT_WARN_LIMIT = 250`、後端 `RESULT_HARD_CAP = 600`）。星期格的 change 事件沒呼叫 `updateSubmitState()` 是對的；查詢鈕與最愛共用 `isSearchValid()`（要有分店或老師）。審查常把它當成 bug 提出。
- **套用最愛時，最愛裡的老師／課程若已不在選項清單，會悄悄略過、不報錯也不提示**：老師與課程清單是「目前有課」的名單，老師最後一堂課後約兩週就會從清單消失。只有老師的最愛：條件被清空、跳「請先選擇一些分店或老師」、不查詢；老師＋分店的最愛：老師條件被略過、查出整間分店且沒有提示。有人回報「按最愛查出來的課不對」時先想到這個。
- 搜尋老師時，被搜尋框藏起來的已勾選 pill 畫面上看不到，但查詢仍會帶上，沒有提示。
- 分享網址帶老師或課程、而 `/filterOptions` 失敗時，那些條件被丟掉、自動查詢只帶分店，結果比網址原本的條件寬（同時會跳服務錯誤視窗）。
- 結果頁點老師、查詢還沒回來時按返回，查詢回來會把結果頁再叫出來（與手動查詢「按了就是要看結果」一致）。
- 「清除篩選記憶」靠 `location.reload()`：網址若仍帶不足以自動查詢的篩選參數（只有手動編輯網址才碰得到），重新整理後又被網址套回去。
- `withRetryTimeout` 收到 429 要等滿 6 秒才顯示提示：註解寫明的取捨，429 在正式環境很少發生。
- 縮課日只靠人工維護 `REDUCED_SCHEDULE_DATES`，不做自動判斷（見 CLAUDE.md「縮課日標記」）。只看日期，所以把沒縮課的假日列進清單會誤標紅。要自動化得在爬蟲時依資料算出旗標存進 `classes`（需 migration）。

## 我的最愛

- **「長按最愛可以編輯」提示 pill 是永久的**，已知小問題：載入後 2 秒內就點最愛晶片的人永遠沒被記為看過、pill 每次載入都會出現；點掉 pill 時監看計時器沒停、可能同時送出 `fav_edit_notice_shown` 與 `fav_edit_notice_dismiss`；白字在彩虹的橘黃段對比偏低。若有人回報 pill 一直出現，優先處理第一項（例如套用最愛 N 次後也記為看過）。
- `fav.color`／`fav.icon` 沒有驗證：最愛只存在使用者自己的 localStorage，沒有匯入或分享功能，沒有可利用的路徑。
- 黃鈴鐺在提醒發送後不會自動變灰（點一下只是取消一個不存在的提醒）。

## 語音

- 聆聽語音時切到背景，只收畫面、不 abort recognition：手動 abort 疑似會讓整個分頁的音訊狀態卡住，代價是回來時可能看到遲到的訊息。
- `/transcribeVoice` 每日額度（2000 次）用完回的也是 429，畫面顯示「操作太頻繁，請稍後再試」，分不出兩種 429。
- 語音沒有「每 IP 每天上限」（見 [`voice-search.md`](voice-search.md)）。
- 同音字容錯的代價與英文別名誤中，見 [`voice-search.md`](voice-search.md) 的「已知限制」。

## 後端與資料

- **被限流的請求也寫 D1 存取紀錄**：報表要看被擋下的次數。
- **全站每日額度與登入失敗鎖定用 KV，每 IP 每分鐘限流改用 Workers 原生 `[[ratelimits]]` binding，皆不改成 isolate 記憶體**：記憶體版各 isolate 各算各的，限流會失效；原生 `[[ratelimits]]` 在邊緣本機評估並背景同步，既維持跨 isolate 效力又避開 KV 分鐘 bucket 的跨區冷讀取延遲。
- 後台登入鎖定是非原子的 KV 讀後寫，防線是 `MANUAL_SCRAPE_TOKEN` 夠長（見 CLAUDE.md「後台登入」）。
- 官網回「有效但沒有課」（`status:true`、一排空物件 `{}`）與 Express 店真的沒課長得一模一樣，無法區分，所以仍會清空那間分店；官網出錯的訊號（`status:false`）已經處理。
- `cleanupStaleBranches` 一次要清超過約 99 間孤兒分店時會撞 100 個綁定參數上限：要一次從 seed 移除近百間分店才會碰到。
- `branches` 資料表只寫不讀但不 DROP：每天約兩百多列寫入量很小；要移除得先部署停止寫入的程式、再對正式庫 `DROP TABLE`，順序一反舊程式每輪爬蟲都會出錯。
- 分店超過 40 間時不把分店條件下推進 SQL：`queryClasses.js` 已有參數上限檢查，40 是有註解說明的取捨。
- 提醒清單 `GET /myReminders?endpoint=...` 的推播 endpoint 會出現在網址（Worker 請求紀錄看得到）：endpoint 本身就是憑證，改 POST 要動前後端，紀錄只有維護者自己看得到。
- 單次 cron 最多處理 800 筆到期提醒（`MAX_DISPATCH_PER_RUN`，Workers 單次執行的 subrequest 上限約 1000），超過的留到下一個 5 分鐘接著送，不會丟掉。`/registerReminder` 不驗證 push endpoint 是否真實存在，所以有人大量灌假提醒時，真的提醒最多被延後幾個 5 分鐘週期；要杜絕得驗證訂閱真實性，成本不划算。
- 開課時間在凌晨 01:30 以前的課，「課前 90 分鐘」會落在前一天、登記時 `remindAt` 可能已過去：課表一般沒有這種時段。
- 每月壓縮寫彙總表的 `INSERT OR REPLACE` 沒改成累加：現行寫法已讓兩輪同時跑變成空轉，而且寫入時間戳都是伺服器當下產生，不會有遲到的舊月份明細。
- `cachedStats` 在快取過期瞬間會重複計算：目前流量下效益小。
- 公開排行每次即時合併明細，不另存累加計數：要動 schema、migration、rollup，目前單條查詢夠快。
- 廣告曝光／點擊可被灌水（只驗 adId 存在）。
- `/scanNewBranches`、`/rollupAnalyticsManual` 兩條路由前端沒有入口：是手動維運入口。
- **`npm audit` 在 `worker/`、`hosting/` 殘留 `ws`（miniflare 內層）的 DoS 通報**：都是 devDependency、只在本機開發跑，正式站不含；只有 `npm audit fix --force`（會把 wrangler 降到 3.x）能清掉，不做，等上游更新。
- **git 歷史不改寫**：force push 會讓所有 clone 與編號失效，而且已被抓取的資料收不回。
- `scrape.js`、`ssrBranch.js`、`reminders.js` 等檔案有些 export 看似多餘，是比對測試用的接縫。

## 前端與頁面

- 篩選頁的已知取捨見 [`filter-page-ui.md`](filter-page-ui.md)：收合的地區看不到它的全選鈕、桃園與新竹沒有全選（語音整區詞的理由）、已選數量徽章對比約 3.5:1。
- `admin.html` 內嵌 Cloudflare 帳號 ID、D1 資料庫 ID、GA 資源 ID 與 Web Analytics site tag 的連結：這些 ID 都不是憑證，repo 與靜態檔都是公開的，搬到別處沒有擋到任何人；D1 資料庫 ID 本來就寫在公開的 `wrangler.toml`。
- 首頁四張圖表各自註冊 `window` 的 `resize` 去呼叫 `chart.resize()`，雖然 Chart.js 設了 `responsive: true`：看似多餘、刻意保留。
- 下載圖片「轉檔」階段逾時（10 秒）後，晚到的 `canvas.toBlob` 回呼仍會觸發下載或打開 iOS 預覽視窗：手機卡到 10 秒又自己回來很罕見，而且結果是使用者得到他要的圖。
- 跨年煙火放完用 `readStored("wg_theme") !== "dark"` 判斷「使用者有沒有自己選深色」：無痕模式（儲存空間寫入失敗）的使用者在放煙火期間手動切成深色，放完仍會被換回淺色；只發生在跨年那幾個小時。
- `manifest.json` 的 `background_color` 寫死 `#ffffff`：選了深色模式的 PWA 使用者在 Android 啟動畫面會先看到白底；主題是使用者在網頁裡切的，靜態 manifest 無法依使用者變化。
- 安全面的低信心觀察，都沒有實際攻擊路徑：`setOptions` 要呼叫端自己跳脫、推播通知網址的 `/\t/` 小缺口只影響攻擊者自己的通知、留言內容可夾帶 Markdown 連結進 Teams 卡片。
- **舊瀏覽器的 `<dialog>` 備援只做到「看得到、關得掉」**（Safari 15.4 以前）：沒有 Esc、焦點鎖定與背景 inert，每個 modal 都有按鈕可以關；`toSorted`、`Promise.withResolvers` 的備援也在 `common.js` 的相容區塊。
- **`.collapsible` 展開有兩條路是刻意的**：只有 Chrome／Edge 129+ 走 `calc-size()`，Safari／Firefox 仍是 inline `max-height` 快照。不要為了統一拿掉舊路徑，那是手機主力瀏覽器在用的。
- **不為 SEO 在可見畫面上新增分店超連結清單、定位說明句或分店大標（分店頁僅由 `sitemap.xml` 與 `llms.txt` 索引）**：單一分店課表在官網本來就查得到，本站核心特色是跨分店複選查詢且畫面維持極簡工具介面；SEO／GEO 以 meta、JSON-LD、SSR 隱藏區塊、`sitemap.xml` 與 `llms.txt` 處理，不為搜尋引擎改動可見畫面。
