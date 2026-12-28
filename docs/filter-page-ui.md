# 篩選頁介面（分店區、老師搜尋、樣式與無障礙）

> CLAUDE.md 只留摘要與地雷；這份是現行完整說明。改分店區、老師搜尋、膠囊顏色、hover、對話框關閉方式之前先讀。

## 分店區

- 頂端 `#branchSectionHead` 只有位置標籤與 1／3／5 km 距離鈕。「xx全選」鈕在各地區裡（`.zone-group` 最前面），跟地區標題 `.zone-toggle`、分店膠囊排在同一行（`.zone-group` 是 `display:contents`）。台北區有「台北」「新北」兩顆；台中、台南、高屏各一顆；**桃園、新竹刻意沒有全選**：語音搜尋把每顆全選鈕當成整區詞，新竹區含苗栗，加了會讓講「新竹」變成連苗栗一起選。
- 全選鈕的 `data-select-all-city`／`data-select-all-zone` 也是語音整組詞的來源（`voice-search.js` 的 `branchTerms()` 從 `#branchGrid` 讀），範圍跟按鈕一致。新增或搬動全選鈕不用改語音，但要跑 `npm run test:voice`。
- **收合的地區看不到它的全選鈕**（已接受）：要先展開再按；全選會自動展開該地區。收合時靠標題上的已選數量徽章看選了幾間。
- `updateZoneCounts()` 由 `updateSubmitState()` 呼叫（勾選、全選、套用最愛、定位、語音、重設都會經過）：更新徽章 `.zone-count`、全選鈕的 `.on` 與 `aria-pressed`、地區標題的 `aria-label`（「台北，已選 22 間」；沒選時移除）。新增會改勾選的路徑若沒經過 `updateSubmitState()`，徽章會過期。
- **徽章必須是 `position:absolute`（浮在標題右上角、不佔寬度）**：改成行內會讓數字出現、變兩位數時整排膠囊往右推，連點兩下時第二下就點歪。
- 分店排序（`wg_branch_clicks`）：點選時只計次，載入與返回篩選頁才依次數重排各地區；點的當下不重排。

## 老師搜尋

- 老師圖示（`.section-tag`）右邊是放大鏡 `.search-toggle`（跟老師圖示同大小的 48×31 膠囊），點了在同一行橫向展開搜尋框（`.search-wrap.open`，`flex-grow` 0→1）。高度固定 31px，不隨字級變。
- 收合與開關都在 `script.js` 的 `setSearchOpen()`：**收合一律清空文字並觸發 `input`**，名單才會恢復完整、不留看不見的篩選。展開時在同一個點擊內 `input.focus()`（iOS 才叫得出鍵盤）；× 有字時清空、沒字時收合；Esc 收合並把焦點還給放大鏡；「清除篩選」會一併收合（`wg-search-close` 事件）。
- **刻意不做「失焦自動收合」**：iOS 點按鈕不會給它焦點，失焦先收合、接著 click 又展開，會閃一下。
- 輸入框收合時 CSS 用 `visibility:hidden`（延遲到動畫跑完），展開時要**立刻** visible，`focus()` 才進得去：不要給展開狀態加 `visibility` 的 transition。

## 樣式規則

- **所有 `:hover` 規則包在 `@media (hover:hover)`**：觸控裝置點一下後 `:hover` 會黏住，虛線外框一直留著。新增 hover 效果照辦。
- **iOS／iPadOS 的輸入框一律 16px**（`@supports (-webkit-touch-callout:none)`，涵蓋 `.section-search`、`.mail-textarea`——後者現在在通知頁的留言視窗 `#mailModal` 裡）：小於 16px 時 WebKit 點進去會自動放大頁面；其他裝置維持原字級。老師搜尋（`.search-wrap .section-search`）與 `.mail-textarea` 另外用 `transform:scale()` 縮成看起來 12.5px（同一段 `@supports` 裡的 `--ios-scale`）：改這兩個框的高度、內距、邊框、圓角時，這裡也要跟著改（都要除以比例）；iOS 的留言框因此是固定高度。新增輸入框要加進這條規則，**而且這段 `@supports` 要放在那些輸入框自己的 `font-size` 之後**（同優先權、後面的贏，放前面會被蓋回去；`.mail-textarea` 就因此失效過）。
- **強調色寫在 `:root`**（`--pink`、`--blue`、`--violet`、`--gold`、`--amber`），各區塊用 inline `--accent:var(--x); --accent-on:var(--x-on)`。**選中膠囊的底色用 `--accent-on`**（比強調色略深，白字約 3.5:1），其餘（hover 文字、邊框、徽章以外的標籤）仍用 `--accent`。新增區塊要同時給兩個變數。最愛顏色單選與排行圖表長條色刻意仍是寫死的色碼。
- `--sub`（次要文字）淺色是 `#6b6b6b`，深色模式不動。
- **字型是 `"Nunito", sans-serif`（`--font-ui`），不要加明確的中文字型堆疊**：加了 Microsoft JhengHei／PingFang 之後，字重比正式站原本的呈現輕。Chart.js 的字型要與它一致。
- 選中膠囊的斜紋動畫在 `prefers-reduced-motion` 時停止，斜紋留著當選中標記。

## 對話框

- **取消一律是右上角的 ×，底部不放取消鈕**（清除記憶、課前提醒、定位權限）；剩單一主按鈕時撐滿寬度。有 × 的對話框內文上方多留空間（`.modal-box:has(> .modal-close-btn)` 的 `padding-top`），長句不會被蓋到。清除記憶的 `autofocus` 在 ×，不要放在破壞性按鈕上。
- 知會用的單一「確定」（伺服器異常、重複查詢）不加 ×。後台 `admin.html` 的重抓確認仍有「取消」鈕，不在這個規則內。

## 無障礙

- 自製下拉選單（`common.js` 的 `enhanceCustomSelect`）有 `aria-haspopup`／`aria-expanded`／`aria-controls`、`role=listbox`／`option`、`aria-selected`，鍵盤：方向鍵（月份是四欄格狀，上下移一列）、Home／End、Enter／Space、Esc、Tab、輸入字母跳選項。
- 六個篩選區的 `<fieldset>` 都有 `<legend class="visually-hidden">`，區塊標籤圖示 `aria-hidden`。
- 全選鈕以 `aria-pressed` 表示「已全選」（它不是真正的切換鈕，再按一次仍維持全選；`aria-pressed` 只用來傳達狀態）。
- 已知不足：徽章是 11px 白字配 `--accent-on` 底，約 3.5:1，低於 4.5:1；沒用真的螢幕閱讀器實測過。
