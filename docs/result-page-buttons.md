# 結果頁底部按鈕列與下載圖片

> CLAUDE.md 只留摘要與地雷；這份是現行完整設計。改這排按鈕或下載圖片之前先讀。

結果頁底部按鈕列由左到右是：粉色愛心 `#addFavoriteBtn`、返回、綠色複製鈕 `#copyMenuBtn`。

## 愛心

- 開 `#addFavoriteModal`（新增模式）。
- 這組篩選已經在最愛裡就變灰（`.gray-btn`＋`aria-disabled`，**不是 `disabled`**，才按得下去），按下去只顯示提示「這組篩選已經是最愛了」、不開視窗。
- 比對用 `filterStateKey()`（每組值排序後比，因為老師排序會改 DOM 順序），只比篩選內容、不管名稱／圖示／顏色；`updateFavoriteHeart()` 在 `showResultView()` 與 `renderFavorites()`（任何新增、編輯、刪除之後）呼叫。
- 能存最愛的前提是進得了結果頁：超過 250 筆（只提示縮小條件）或查無課程（只顯示提示）的組合都不進結果頁、存不了——查不到的組合存了也沒用。
- 第一次新增最愛的「長按可編輯」提示掛在愛心鈕上（文字「已加入最愛，回篩選頁長按可編輯」），不能掛在最愛晶片上：新增時 `#favoriteSheet` 是隱藏的，量不到位置，提示會跑到畫面外。

## 複製鈕

綠色，收起時是分享節點圖示（`fa-share-nodes`），展開時變灰色的 ×。點開往上長出三顆**純圖示**按鈕（沒有文字）：

1. 靠近手指：`#copyResultsBtn` 複製文字（`fa-copy`）。
2. `#shareUrlBtn` 複製連結（`fa-link`）。
3. 最外側：`#downloadImageBtn` 下載圖片（`fa-image`、橘色 `.orange-btn`）。下載是較「重」的動作（要另外載入 JS、產生圖片），所以排最外側。

選項是絕對定位、收起時 `visibility:hidden`；點外面、按 Esc、選了其中一個都會收起，提示掛在主鈕 `#copyMenuBtn` 上。`setCopyMenuOpen()` 在 `showResultView()` 會先收起。GA 事件 `copy_results`、`share_url` 名稱不能改（維持跟舊數字可比），另有 `open_copy_menu`、`download_image`。

`copyTextWithToast` 要把 `navigator.clipboard.writeText` 包進 `try` 轉成失敗的 Promise（沒有剪貼簿 API 的舊 WebView、非安全環境會**同步**丟 `TypeError`）；**不要**改成 `Promise.resolve().then(...)` 延後呼叫，因為 iOS Safari 要求剪貼簿寫入發生在點擊的同步呼叫鏈裡。複製失敗顯示「複製失敗，請手動選取」；通知頁「複製網站網址」失敗也一樣。

## 下載圖片

**載入**：`script.js` 的 `loadHtml2Canvas()` 點了才動態載入 `vendor/html2canvas.min.js`（vendor 進來不吃 CDN，套用 `_headers` 既有的 30 天快取，只有真的點下載才付出這個流量，不跟著首屏載入）。`loadHtml2Canvas()`／`loadChartJs()` 都是共用的 `createVendorScriptLoader(src, checkLoaded, onReady)` 做出來的：載入失敗會清掉快取的 promise、下次呼叫才會重新嘗試，失敗的 `<script>` 節點也會從 DOM 移除。

**點擊當下的鎖定**：截圖是非同步的，載入／產生圖片這段期間若畫面被改動，會截到不是使用者點擊當下的畫面，所以：

- `disabled` 住 `#downloadImageBtn` 與 `#backBtn`；
- 把 `.page` 設成 `pointer-events:none`（結果列表裡的老師名字、PWA 小鈴鐺都點得到，點了會改動 `.page` 的內容，不是只鎖兩顆按鈕就夠）；
- 用一次 `setTimeout(...,0)` 讓瀏覽器先畫出轉圈圈，再做會卡住主執行緒的 html2canvas 運算；
- 載入（10 秒）、截圖（20 秒）、轉檔（10 秒）各自用 `withTimeout()` 逾時，失敗提示會帶階段名稱（例如「圖片產生失敗（截圖）」）；`finally` 一定把按鈕、`.page` 的點擊與圖示還原。`document.fonts.ready` 只等 2 秒、等不到就直接截；`imageTimeout: 3000`。

**截圖內容與參數**：

- 截圖目標是 `#resultArea`（**只有課程列**，不含標題與白卡）。四周留白由 `onclone` 給複製出來的 `#resultArea` 加 `DOWNLOAD_IMAGE_PADDING`（15px，border-box，圖片寬度不變）。
- **圖片寬度固定成手機寬度**（`DOWNLOAD_IMAGE_WIDTH = 420`，略窄於 `style.css` 的 `@media (max-width:480px)` 斷點以確保觸發手機版樣式）：桌機瀏覽器 `.page{max-width:900px}` 會讓截圖很寬，不適合直接分享。用 html2canvas 的 `windowWidth` 讓它在內部另外開的複製視窗裡用這個寬度重新排版，不是單純裁切或縮放桌機版的排版；只影響截圖當下那份複製視窗，使用者畫面不會變窄。
- `scale` 鎖 `Math.min(devicePixelRatio, 2)`：圖片只會用固定手機寬度分享，不需要吃滿高 DPI 螢幕預設的 2～3 倍，不然像素數會暴增好幾倍。
- `backgroundColor` 帶入 `body` 目前的實際背景色（淺色是米色 `--bg`、深色是對應的深色），圖片是不透明的。深色模式下卡片與標題顏色不用特別處理，html2canvas 會照實際的 `background-color`／文字顏色畫，圖片本來就跟著當下主題。
- 輸出用 `canvas.toBlob()`＋`URL.createObjectURL()`（不用 `toDataURL()`，課程筆數多、圖片長的話 base64 字串會很肥）。檔名固定 `WG課表_YYYY-MM-DD.png`（當天台灣日期）。

**排除元素：不要在函式裡逐一列舉**，`ignoreElements` 只認兩種標記：

1. `.visually-hidden`（clip:rect() 技巧藏起來的文字，html2canvas 不支援 clip 會露出來，例如頁尾 SEO 文字、標題裡給讀屏器看的全名）；
2. 帶 `data-export-exclude` 屬性的元素（PWA 小鈴鐺 `.bell-icon`、廣告橫幅 `#adBanner`、語音原句標籤——「不想出現在分享圖裡」的產品決策，跟是否隱藏無關）。

以後要排除新東西，照這兩種分類標記即可，不用改函式本身。

**`onclone` 做的事**（只動截圖當下那份複製 DOM，真正畫面不受影響）：

- 拿掉所有 `.sheet` 的陰影（不是只挑 `#mainFormSheet`）：html2canvas 畫不出模糊的 `box-shadow`，`.sheet` 的 `0 8px 24px rgba(0,0,0,0.08)` 會被近似成一整排由淺到深的色塊，像鬼影一樣疊在卡片邊緣和每一列中間。
- 把複製 DOM 的 `body.style.minHeight` 設成 `"0"`：`body` 有 `min-height:100vh` 加上 flex 預設的 `align-items:stretch`，會把 `.page` 撐到跟模擬視窗一樣高，課程不多時下面會留一大片空白。
- 把所有 `.teacher-link`（結果列表裡可以點的老師名字，平常是橘色）的顏色改成 `body` 的文字色（`--ink`，跟著目前主題）：下載圖片裡沒有「可以點」這件事。
- 把代課列的警示圖示 `.result-flag-icon` 換成內嵌 SVG（`flagIconSvg()`）：圖示由 `fa-icons.css` 以 CSS `mask-image` 繪製，而 html2canvas 不支援 `mask-image`（會畫成實心色塊）。SVG 被轉成圖片再畫，讀不到 `currentColor` 與 `em`，顏色與像素尺寸要從真實畫面的圖示算出來明確帶入；間距用 `margin`、SVG 不能帶 `.result-flag-icon`（它有 `padding-right`，padding 會被算進圖片框、把圖形擠扁）。**截圖範圍內新增任何 `.fa-solid` 圖示都有同樣風險**，要比照換成 SVG。

## iOS／Safari

- **`<a download>` 不會真的存檔**：`isIOS()`（用 `navigator.platform`／`userAgent` 判斷，iPadOS 13 起偽裝成 Mac 要另外用有沒有觸控分辨）為真時，改把產生的圖片顯示在 `#downloadImagePreviewModal`（`<img>`＋「長按圖片即可儲存到相簿」），讓使用者長按儲存。CSP 的 `img-src` 因此要有 `blob:`。預覽視窗的 `blob:` URL 要等使用者關窗才 `revokeObjectURL`（不能 1 秒後就收回，長按儲存可能要花一點時間）。其他瀏覽器是 `appendChild` 進文件再 `click()` 再 `remove()`（部分瀏覽器對沒掛進文件的 `<a>` 觸發 `click()` 不保證會下載），1 秒後收回 URL。
- **頁面上任何地方（不限截圖範圍內）有 `loading="lazy"` 的 `<img>`，會讓 html2canvas 在 Safari 永遠卡住**（目前是通知頁的 QR code）。html2canvas 在 WebKit 上是**先**等複製文件裡每一張圖片載入（沒有逾時）、**之後**才呼叫 `onclone`，所以在 `onclone` 改 `loading` 來不及。正確做法是截圖前先把**真實頁面**上的 `img[loading="lazy"]` 改成 eager 並等載入（`script.js` 下載鈕 handler 裡）。桌面 Chrome 的 UA 也含 AppleWebKit，但對隱藏的 lazy 圖不會卡，所以桌面測不出這個問題，要實機 iPhone 驗證。
- iOS Safari 的 canvas 上限約 1677 萬像素，列數很多時可能超過（71 列約 543 萬、250 列約 1900 萬）。
