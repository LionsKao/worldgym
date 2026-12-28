# 資料庫與資料管線

> CLAUDE.md 只留摘要與地雷；這份是現行完整設計。改 `worker/schema.sql`、`scrape.js`、`analytics.js`，或任何會碰 D1 事件表的查詢之前先讀。表的完整定義以 `worker/schema.sql` 為準。

## 資料表

| Table | 用途 |
| --- | --- |
| `classes` | 爬蟲抓下來的課表 |
| `branches` | **只寫不讀的殘留表**：分店清單的唯一來源是 `branches-seed.js`，全專案沒有任何程式讀這張表（`upsertBranches` 每輪爬蟲仍會寫入，無害，刻意不 DROP）。不要以為分店清單在 D1，也不要新增讀它的程式 |
| `meta_filter_options` | 篩選用課程／老師名稱清單快取（爬蟲跑完才更新；也是 `/trackSearchEvents` 驗證老師／課程名稱的來源） |
| `reminders` | 課前推播提醒登記與發送狀態 |
| `reminder_add_events` / `reminder_add_monthly` | 提醒功能使用量（只記「登記」次數） |
| `voice_daily` | 語音搜尋（`/transcribeVoice`）每日計數：`(day, outcome)` 主鍵，存次數、音檔位元組總和、Whisper 耗時總和。**刻意不用下面那套 events＋monthly**：那套是為了去重人數、留單筆明細，語音刻意不留任何單筆資料（沒有 IP、轉錄文字、音檔、clientId），直接存每天的計數，所以不需要每月壓縮、也不用另外建索引，每天的細節永遠留著。寫入用 `ON CONFLICT DO UPDATE SET cnt = cnt + 1`（原子）。見 [`voice-search.md`](voice-search.md) 的「首頁語音報表」 |
| `ads` | 首頁廣告內容與上下架時間（沒有輪播，每次載入隨機挑一則）。橫幅 `#adBanner` 在 `index.html` 預設 `hidden`、沒有預設文字與連結，有生效中的廣告（或臨時公告）才由 `script.js` 的 `initAdBanner()` 填內容並顯示——不要把預設改回顯示，否則沒廣告時載入會先閃一下再消失。**臨時公告**（例如颱風提醒）是 `script.js` 的 `SITE_NOTICES` 清單，可先排好多則、日期不要重疊（每筆 `text` 文字、`startDate`、`endDate` 不含當天的結束日，選填 `icon` 圖示 class 與 `accent` 標籤底色，預設 `fa-bullhorn`、`var(--navy)`），純文字、沒有連結，今天（台灣）早於 `endDate` 且不早於 `startDate` 才顯示、過期自動消失；優先順序「公告 > 廣告」，公告期間不打 `/ads`、不送廣告點擊統計。要發新公告就在清單加一筆並把 `script.js` 版號加一，不需要 migration，不要走 `ads` 資料表 |
| `ad_events` / `ad_monthly` | 廣告曝光／點擊打點與月度彙總 |
| `teacher_search_events` / `course_search_events` / `branch_search_events`（各有 `*_monthly`） | 老師／課程／分店查詢次數打點與月度彙總 |
| `search_events` / `search_monthly` | 整體查詢次數與結果數 |
| `favorite_events` / `favorite_monthly` / `favorite_client_seen` | 「我的最愛」建立／使用打點，用匿名 clientId 去重估算人數；`favorite_client_seen` 即時維護全時間去重人數 |
| `query_access_log` | `/issueToken`、`/queryClasses` 的存取紀錄，每月清 90 天前的 |

## 事件表與月度彙總

- 事件明細表（`*_events`）**只保留當月**，上個月由每月 cron 壓縮進 `*_monthly` 後刪除明細；所有報表查詢是「彙總表 UNION ALL 明細表」。
- **事件表的索引只留實際被查詢計畫用到的**：它們每次使用者查詢、點最愛、看廣告都會寫入，每個索引都讓每筆寫入多寫一份、每月壓縮刪明細時也要連索引一起刪。所有查詢都是依月份 `substr(createdAt,1,7)` 篩選或分組，所以只需要建在 `substr` 運算式上的索引。新增或改動會碰這些表的查詢時，先用 `EXPLAIN QUERY PLAN`（本機套 `schema.sql` 與正式庫的計畫要一致）確認用到哪個索引，真的需要才加。細節見 README「分析報表明細轉月度彙總」與 `worker/src/analytics.js`。
- **每月壓縮（`rollupAnalyticsEvents`）每個月份是一個 `db.batch()`：用 `INSERT ... SELECT` 從明細現算寫進彙總表、同一批裡刪掉明細，不要改成「先 SELECT 回 JS、再用綁定值 INSERT」**：兩輪壓縮同時跑時（排程遇到後台手動按鈕），後到的那輪會讀到「明細已被刪光」的空結果、把先算好的月度總數蓋成 0，明細沒了就回不來（`analytics.js` 的註解有說明）。

## 時間戳一律用台灣時間（`+08:00`），不是 UTC

`createdAt`／`updatedAt`／`scrapedAt`／`ads.startAt`／`ads.endAt` 都是位移 8 小時再貼 `+08:00` 後綴的 ISO 字串，才能跟其他時間戳直接用字串比較、排序。一律用 `worker/src/util.js` 的函式：

- `nowTaiwanIso()`：現在；往前／往後推用 `taiwanIso(offsetMs)`。
- `taiwanClock()`：要台灣年月日時分時用，再讀 `getUTC*()`。
- `taiwanIsoOf()`：用 `Date.UTC(...)` 湊出來的台灣牆上時間轉字串。
- `todayIsoTaipei()`：台灣今天的日期。
- `taiwanMonthKey(n)`：台灣這個月／往前幾個月的 `YYYY-MM`。

前端的台灣今天日期用 `common.js` 的 `todayIso()`，`currentMonthKey()` 也是它切出來的，前後台都不要自己再算一份。不要在各檔案自己寫 `Date.now() + 8 * 3600 * 1000`，也不要混用 `new Date().toISOString()`（那是 UTC）。

## 爬蟲寫入 `classes`（`worker/src/scrape.js` 的 `replaceBranchClasses`）

**先 upsert 這間分店這一輪的全部列、最後在最後一批裡清掉「這間分店 `scrapedAt` 比這一輪舊」的列**，不是先整間 DELETE 再分批重寫。後者在寫入的這幾百毫秒到幾秒內，這間分店是空的或只有一部分，剛好有人查詢、或 sitemap／SSR 在這時重建並快取 30 分鐘就會看到殘缺資料；寫到一半失敗更會留下殘缺資料。現在任何時刻看到的至少是舊資料，中途失敗舊資料原封不動、下一輪再清。

- **同一間分店同一輪的所有列共用同一個 `scrapedAt`**（它是新舊資料的分水嶺），不要改成逐列 `nowTaiwanIso()`，也不要改回先刪光。`staleDeleted` 是「真正過期被清掉的筆數」。
- upsert 用 `ON CONFLICT(id) DO UPDATE SET`，**只更新同一個 id 下還可能變的欄位**（`branchName`、`teacherName`、`teacherEmpNo`、`roomName`、`isSubstitute`、`scrapedAt`）。不要改回 `INSERT OR REPLACE`（遇到相同 id 會先刪整列再插入，連帶重寫每個索引項目，寫入量大好幾倍）；`className`、`date`、`startTime`、`branchSlug` 都在 id 裡、同 id 必定相同，而且 `className` 有索引，放進 SET 會每輪重寫那條索引。

## 官網課表 API

- **出錯時 HTTP 狀態仍是 200**：內容是 `{"exception":"EXCEPTION","data":"","status":false}`；正常是 `status:true`。`fetchBranchSchedule` 把 `status:false`、有 `exception`、`data` 不是陣列都當失敗丟錯（`runScrape` 逐間 try/catch，該間舊資料原封不動、列進 `errors`）。**不要把錯誤回應改回當成空陣列**：那樣官網一出錯就會清空整間分店，官網整個壞掉的那一輪等於清空全站（`classes` 變 0 列，要等下一輪才恢復）。
- 沒有課的分店（Express）是 `status:true`、`data` 為一排空物件 `{}`，這才是真的沒課、會清空那間分店。這個回應與「官網有效但那間剛好沒課」無法區分。
- 對官網的請求（課表、sitemap）一律帶逾時 `OFFICIAL_SITE_TIMEOUT_MS`：分店是依序逐一抓的，卡住一間，後面全部都在等。
- 排程重抓（`runScheduledScrape`）跑完會檢查結果並發 Teams 通知，條件見 [`architecture.md`](architecture.md) 的 cron 時間表與 CLAUDE.md「Architecture」的爬蟲通知地雷。

## 改 schema 的方式

`schema.sql` 只能對全新資料庫整份執行（大部分的表前面有 `DROP TABLE`，另有 7 張沒有，對既有資料庫重跑會先毀資料再中途報錯，見檔頭警告）。對既有正式資料庫要在 `worker/migrations/` 新增檔案，用 `wrangler d1 execute --remote --file=` 執行，不要直接改 `schema.sql` 後重跑。
