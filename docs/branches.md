# 分店清單與收錄原則：完整設計紀錄

> 這份是從 CLAUDE.md 逐字搬過來的原文（2026-11-23 搬遷，內容沒有改動）。CLAUDE.md 只留分店清單一致性檢查與收錄原則的現行設計摘要與改動時的地雷；要改相關程式之前先讀這份。
> 內文提到「某段」若指的是 CLAUDE.md 的段落，請回 CLAUDE.md 找；提到的日期是當時使用者做決定、回報問題的日期。

分店資料散在 `worker/src/branches-seed.js`（唯一來源）、`script.js` 的 `BRANCH_SLUG_ORDER`、`index.html` 寫死的分店 pill（含縣市、顯示名稱、經緯度）與備援用的靜態 `sitemap.xml`，沒有 build step 能自動同步。這支腳本只讀檔，檢查四處是否對得上；**加上 `--base=<git ref>` 才會驗證 seed 的順序「只能往後附加」**——三處同步插到中間時，光比對三處是看不出來的，但舊的短代碼分享網址會指到別間分店。同時會檢查 `branches-excluded.js`（見下）的格式、重複與跟 seed 有沒有重疊。有錯誤 exit code 為 1。

**本站只收「不用付費的團體課」，官網有、但沒收進 seed 的分店都是刻意的**（Express 店，有的另外只有 Studio X 付費課），不是漏掉。為了讓每月的分店掃描只通知「真正新出現」的網址，這些不收的網址記在 `worker/src/branches-excluded.js` 的 `EXCLUDED_BRANCHES`（slug → 理由；2026-10-13 逐一查證並經使用者確認：36 間 Express ＋ 1 個別名網址 `caotun`，它跟已收錄的 `nantou-caotun` 是官網同一間草屯店的兩個網址）。Express 不會有免費團課，所以不收的網址不需要定期重新檢查。收到 Teams「疑似新分店」通知時：有不用付費的團課 → 照上面流程加進 seed（`BRANCH_SLUG_ORDER`、`index.html` pill 一起，只能往後附加）；不收 → 加進 `EXCLUDED_BRANCHES` 並寫理由。同一個 slug 不能同時在 seed 與 `EXCLUDED_BRANCHES`（`check:branches` 會擋）。另有 `EXPECTED_MISSING_FROM_SITEMAP`：已收進 seed、但官網 sitemap 還沒有的預售分店（目前是桃園藝文 `taoyuan-yiwen`、桃園八德 `taoyuan-bade`，八德 2026-10-25 開始預售），掃描不把它當「疑似下架」；官網建了分店頁、有課表之後爬蟲會自動抓進來，那時可以順手刪掉這一項。已收進 seed 但官網分店頁還沒有任何課的（目前是苗栗竹南 `miaoli-zhunan`）不需要登記——它在 sitemap 裡，掃描本來就不會報。

## 補充（2026-11-23 從 Claude 的本機記憶搬來；上面是 CLAUDE.md 的原文，這一節不是）

以下是之前只存在本機記憶裡的決定與查證結果：
- 官網 sitemap 有、seed 沒有的 37 個網址記在 `EXCLUDED_BRANCHES`（2026-10-13 逐一查證）。使用者看過 10/2 的 Teams 月度通知後確認：`caotun` 是官網同一間草屯店的別名（已收錄的是 `nantou-caotun`，兩頁標題相同），其餘 36 個全是 Express。Express 不會有免費團課，所以不收的網址不需要定期重新檢查（「對不收網址每月自動重查」不用做）。
- **容易搞混**：台北光復店（`taipei-guangfu`）有免費團課、已收錄；新竹光復店是 Studio X 付費課、不收。
- **預售分店**：桃園藝文 `taoyuan-yiwen`（官網 sitemap 還沒有，登記在 `EXPECTED_MISSING_FROM_SITEMAP`，確定預售中、營業後才有課表）、苗栗竹南 `miaoli-zhunan`（官網有頁、0 堂課）。有課之後爬蟲會自動抓進來，不用改程式。使用者 2026-10-13 決定**先不在篩選頁替它們加「預售」標示**（靜態寫死會過期、動態要動 Worker 與資料表）；目前單選那兩間只會看到通用的「查無符合條件的課程」。若之後想做，最低成本是只改 0 筆提示文案；別主動提議，除非使用者重提。
- **竹南「以前有沒有課表」不要再追**（使用者 2026-10-13 喊停：「竹南店查詢率超低，放棄」）：官網對竹南每週回 7 筆空物件 `{}`（每天一筆佔位），跟其他沒課的分店（如 `taoyuan-nankan`）同形狀，所以官網沒壞；竹南從 2026-08-12 初版就在 seed；正式庫只留目前資料，無法回頭驗證以前有沒有課。
