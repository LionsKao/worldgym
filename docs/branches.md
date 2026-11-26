# 分店清單與收錄原則

> CLAUDE.md 只留摘要與地雷；這份是現行完整設計。新增或調整分店、處理「疑似新分店」通知之前先讀。

## 資料散在四處

分店資料在：`worker/src/branches-seed.js`（**唯一來源**）、`script.js` 的 `BRANCH_SLUG_ORDER`、`index.html` 寫死的分店 pill（含縣市、顯示名稱、經緯度），以及備援用的靜態 `sitemap.xml`。沒有 build step 能自動同步，所以新增或調整分店後一定要跑：

```bash
cd worker && npm run check:branches -- --base=origin/main
```

- 它只讀檔，檢查四處是否對得上，有錯誤 exit code 為 1。
- **加上 `--base=<git ref>` 才會驗證 seed 的順序「只能往後附加」**：短代碼就是分店在陣列裡的位置，順序一變，舊的短代碼分享網址就會指到別間分店；三處同步插到中間時，光比對三處是看不出來的。
- 同時檢查 `branches-excluded.js` 的格式、重複，以及跟 seed 有沒有重疊（同一個 slug 不能同時在 seed 與 `EXCLUDED_BRANCHES`）。

## 收錄原則

**本站只收「不用付費的團體課」**，官網有、但沒收進 seed 的分店都是刻意的，不是漏掉：

- Express 店（有的另外只有 Studio X 付費課）。這些不收的網址記在 `worker/src/branches-excluded.js` 的 `EXCLUDED_BRANCHES`（slug → 理由），為了讓每月的分店掃描只通知「真正新出現」的網址。Express 不會有免費團課，所以不收的網址不需要定期重新檢查。
- 別名網址：官網同一間分店的另一個網址（例如 `caotun` 是已收錄 `nantou-caotun` 的別名，兩頁標題相同）也記在 `EXCLUDED_BRANCHES`。
- **容易搞混**：台北光復店（`taipei-guangfu`）有免費團課、已收錄；新竹光復店是 Studio X 付費課、不收。

## 收到 Teams「疑似新分店」通知時

- 有不用付費的團課 → 加進 seed，`BRANCH_SLUG_ORDER` 與 `index.html` pill 一起加，**只能往後附加**，再跑 `check:branches`。
- 不收 → 加進 `EXCLUDED_BRANCHES` 並寫理由。

## 預售分店

- `EXPECTED_MISSING_FROM_SITEMAP`（同樣在 `branches-excluded.js`）登記「已收進 seed、但官網 sitemap 還沒有」的預售分店，月度掃描不把它當成「疑似下架」。官網建了分店頁、有課表之後爬蟲會自動抓進來，那時可以順手刪掉該項。清單以檔案內容為準。
- 已收進 seed、官網分店頁已存在但還沒有任何課的分店不需要登記——它在 sitemap 裡，掃描本來就不會報。
- 篩選頁沒有「預售」標示：單選這類分店只會看到通用的「查無符合條件的課程」。
- 官網對沒有課的分店每週回 7 筆空物件 `{}`（每天一筆佔位），是正常形狀，不是官網壞掉。
