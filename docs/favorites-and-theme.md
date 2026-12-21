# 我的最愛的編輯、清除記憶與深色模式

> CLAUDE.md 只留摘要與地雷；這份是現行完整設計。改最愛、清除記憶或主題相關程式之前先讀。

## 我的最愛的編輯

- **資料**：最愛只存在 localStorage `wg_favorites`（`{label, icon, color, state}` 陣列），**沒有 id，用陣列位置辨識**。`getFavorites()` 只收「陣列、每筆是帶 `state` 的物件」的資料，壞掉的筆數下次存檔時掉掉。
- **入口**：長按晶片約 0.5 秒（`script.js` 的 `bindFavoriteLongPress`；桌機右鍵、鍵盤 Menu 鍵走 `contextmenu`），短按仍是套用並查詢，所以編輯不能綁在一般點擊上。
- **編輯與新增共用 `#addFavoriteModal`**：`favEdit` 是 `null` 就是新增模式，否則是編輯模式（`{target, chip, index, newIndex, total}`）。儲存／刪除前用 `target` 的內容在最新的清單裡重新找（`findFavoriteIndex`），多個分頁同時開著時才不會改到別顆。編輯只改名稱／圖示／顏色／順序，`state`（篩選條件）不動，要改條件就刪了重建。 這個視窗是原生 `<dialog>`：Esc／返回手勢經 `onModalCancel` 走 `closeFavoriteModal()`，一樣會清掉 `favEdit`。
- **刪除**：編輯視窗的垃圾桶按了就直接刪，**沒有二次確認**。資料先寫回 localStorage，被刪的晶片再跑 `.removing` 動畫（`style.css` 的 `fav-remove`，時間要跟 `script.js` 的 `FAV_REMOVE_ANIM_MS` 一致；設了「減少動態效果」就跳過），動畫結束才重畫清單。
- **GA 與後端打點**：編輯與刪除只送 GA 事件（`edit_favorite`、`delete_favorite`），**不打 `/trackFavorite`**（後端白名單只收 `add`／`apply`，`favorite_events` 只統計建立與使用）。GA 事件不帶最愛名稱（自由文字，可能是人名）。
- **「長按最愛可以編輯」提示 pill**（`FAV_EDIT_NOTICE`，會流動彩虹底色）是**永久的提示**：有最愛、而且還沒「看過」（localStorage `wg_fav_edit_hint_seen`）就接在所有最愛後面出現。
  - 第一次新增最愛的人，從結果頁回到篩選頁就會看到它（新增是從結果頁的愛心來的，當下最愛區塊是隱藏的，所以不在新增當下提示）。
  - 「看過」＝pill 完整出現在畫面上連續滿 2 秒（載入遮罩還在、分頁在背景、最愛列被藏起來都不算），滿了才寫記號、下次載入不再出現；點一下則收合並立刻記為看過；真的開過編輯視窗也記為看過。
  - `.fav-item` 的 `user-select:none`／`-webkit-touch-callout:none` 是防 iOS 長按選字，別拿掉。
- **最愛晶片的彩虹／奶油底色是永久保留的**：`.fav-rainbow`／`.fav-rainbow-flow`／`.fav-cream`／`.fav-cream-flow` 樣式、`--rainbow-stops`／`--rainbow-cycle`／`--cream-rainbow-stops`／`--cream-rainbow-cycle` 變數、`script.js` 的 `FAV_RAINBOW_CLASSES` 都要留，不然已存成這些顏色的最愛會失去底色。選色視窗已經沒有彩虹色票，這些樣式只服務舊資料。
  - 這四個值（`rainbow`、`rainbow-flow`、`cream`、`cream-flow`）不是色碼，晶片不設 inline 背景、改加 class；都是 **45° 斜紋**（`135deg` 漸層），流動的位置寫死成一個循環、水平每 90px 重複，平移 90px 無縫接回，**stops 與 cycle 是同一組顏色，改色要一起改**。
  - 選色視窗對不到色票的舊值（彩虹、已過期的紅綠斜紋）編輯時整組不勾、儲存沿用原值，改選別的顏色就回不去；`checkFavoriteRadio` 只比對看得見的色票（`isFavoriteRadioShown`），避免新增模式把新最愛偷偷存成藏起來的顏色。
- 近黑色的最愛顏色（`#2b2b2b`）在深色模式要有外框才看得見。
- **沒有最愛時，篩選頁最上面的「我的最愛」卡片（`#favoriteSheet`）整張隱藏**（多數人沒用過最愛，顯示一張用不到的卡只會把真正的篩選往下推）。做法：`renderFavorites()` 依有沒有最愛切換獨立 class `fav-none`（`style.css` 的 `#favoriteSheet.fav-none{display:none}`），**不碰 `hidden`**——`showFilterView` 等處會直接切 `hidden`，用 `hidden` 的話切回篩選頁時會把空卡片又翻出來；`index.html` 預設就帶 `fav-none`，載入時不會先閃一下。篩選頁沒有地方介紹最愛，入口只剩結果頁底部的愛心鈕；「長按最愛可編輯」的提示 pill 有最愛才會出現。刪掉最後一個最愛時整張卡會消失，下面內容會往上跳一下。

## 清除記憶分兩顆按鈕

通知頁最下面 `#quickLinksSheet` 的「清除記憶」（排在主題切換鈕後面、官網連結前面）開 `#clearMemoryModal`，`script.js` 的 `FILTER_MEMORY_KEYS`：

- 「清除篩選記憶」清勾選條件（`wg_selected_*`）、常用排序（`wg_*_clicks`）、分店地區展開狀態（`wg_zone_states`）後重新整理。
- 「清除我的最愛」只清 `wg_favorites` 並重畫最愛列（不重新整理）。
- 兩顆都沒有二次確認（視窗本身就是確認）。
- **不整個 `localStorage.clear()`**：`wg_client_id`（清掉會讓同一個人在最愛統計裡變成新使用者）、`wg_remind_minutes`、`wg_theme`（主題偏好）、`wg_fav_edit_hint_seen`、`wg_debug_force_pwa` 都保留。**新增「篩選記憶」類的 localStorage key 時要記得加進 `FILTER_MEMORY_KEYS`。**
- GA 事件 `clear_memory` 帶 `memory_type`（`filters`／`favorites`）。

## 深色模式

預設淺色、**不跟隨系統設定**。通知頁最下面（`#quickLinksSheet`）有切換鈕 `#themeToggleBtn`，純圖示、沒有文字：目前是淺色就顯示月亮（`aria-label`／`title` 是「切換為深色模式」）、目前是深色就顯示太陽（「切換為淺色模式」），位置在「清除記憶」前面。通知頁最下面這排五顆（深色模式、清除記憶、隱私說明、官網、GitHub）都是純圖示，文字只放在 `aria-label` 與 `title`。選了深色才在 localStorage 留下 `wg_theme=dark`，換回淺色就清掉 key；它是偏好、不是篩選記憶，清除記憶不會動它。

- `theme-init.js`（`index.html` 的 `<head>` 同步載入）開頁時讀 `wg_theme`，在 `<html>` 貼 `data-theme="dark"`，趕在第一次繪製前，才不會先閃白（CSP 不允許 inline script，所以是獨立檔）。切換由 `script.js` 的 `themeToggleBtn` 處理，送 GA 事件 `toggle_theme`（帶 `theme`）。儲存空間被擋時也照樣切換。 `<meta name="color-scheme">`（`index.html`，預設 `light`）由 `theme-init.js` 的 `MutationObserver` 跟著 `data-theme` 同步（切換按鈕與跨年煙火的暫時深色都會改 `data-theme`），讓 CSS 載入前的畫布底色、捲軸與表單元件也跟著；`style.css` 的 `html[data-theme="dark"]` 仍宣告 `color-scheme:dark`，兩邊要一致。
- `style.css` 最後面的 `html[data-theme="dark"]` 區塊翻轉 CSS 變數、並覆寫寫死的顏色。`--navy` 同時當「底色」與「文字／邊框色」，所以另開 `--navy-ink`（淺色同 navy、深色變亮）給文字與邊框用；`--chart-tip` 是圖表提示框底色。**新增寫死的顏色（hex、rgba）時要回頭看深色長怎樣。**
- 圖表（Chart.js）畫在 canvas、吃不到 CSS：顏色由 `common.js` 的 `chartTheme()` 讀 CSS 變數（有快取），option 用函式（scriptable）傳；切換時 `retintCharts()` 清快取並讓所有圖表重畫，不用重建。**新增圖表時顏色不要寫死 hex**，用 `() => chartTheme().xxx`。
- `#loadingOverlay` 的 inline `<style>` 是 `var(--paper,#fff)`，不能寫回白色，否則深色載入時整頁會先白一下。
- 只有 `index.html` 載入 `theme-init.js`；`admin.html`、`403.html`、`404.html` 一律淺色（沒檢查過它們在深色下的樣子；403 對海外 IP 也載不到這支腳本）。
- 切換有 0.3 秒的顏色淡入淡出：`script.js` 在 `<html>` 暫時加 `theme-switching`（約 0.4 秒後移除），`style.css` 最後用 `!important` 的 transition 讓全站一起過場；不常駐（免得干擾平常的 hover 與條紋動畫），`prefers-reduced-motion` 時不做。圖表是 canvas，換色是瞬間的，不跟著淡入淡出。
- `manifest.json` 的 `background_color` 是寫死的白色，不跟主題（已知限制見 [`known-limitations.md`](known-limitations.md)）。

## 通知頁底部按鈕列與留言視窗

通知頁最下面（`#quickLinksSheet`）是一排**純圖示**按鈕（文字只放在 `aria-label` 與 `title`；QR code 鈕只有 `aria-label`，不放 `title`，不然桌面 hover 的原生提示會跟點擊開的 QR 浮層重疊），順序：留言（`#mailOpenBtn`）、複製網址（`#copyUrlBtn`）、QR code（`#qrCodeBtn`）、深色模式、清除記憶、隱私說明、官網、GitHub（互動、偏好、資訊與外部連結三組，外部連結排最後）。新增按鈕也維持純圖示，並補 `aria-label`。
- **留言是 `<dialog id="mailModal">`**（右上角 × 關閉，送出鈕靠右），不再有獨立的留言區塊；開啟靠 `openModal()`，並在同一個點擊手勢內 `focus()` 輸入框（iOS 才會叫出鍵盤）。**關閉視窗不清草稿**，信封鈕會多一個白點（`.has-draft`）提示；送出成功後顯示「意見已送出」，約 1.4 秒自動關閉並清掉狀態，離開通知頁（`showFilterView`）也會清（都走 `resetMail()`）。輸入框字級在 iOS／iPadOS 要 16px（`@supports (-webkit-touch-callout:none)` 那條規則）。
- 隱私說明視窗裡的「香港商世界健身事業有限公司台灣分公司」、「官方網站」、「GitHub」是超連結（`target="_blank" rel="noopener"`）；改文案時連結要保留。
