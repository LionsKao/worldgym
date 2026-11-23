# 我的最愛的編輯、清除記憶與深色模式：完整設計紀錄

> 這份是從 CLAUDE.md 逐字搬過來的原文（2026-11-23 搬遷，內容沒有改動）。CLAUDE.md 只留我的最愛的編輯、清除記憶、深色模式的現行設計摘要與改動時的地雷；要改相關程式之前先讀這份。
> 內文提到「某段」若指的是 CLAUDE.md 的段落，請回 CLAUDE.md 找；提到的日期是當時使用者做決定、回報問題的日期。

## 我的最愛的編輯

**我的最愛的編輯**：最愛只存在 localStorage `wg_favorites`（`{label, icon, color, state}` 陣列），**沒有 id，用陣列位置辨識**。入口是長按晶片約 0.5 秒（`script.js` 的 `bindFavoriteLongPress`；桌機右鍵、鍵盤 Menu 鍵走 `contextmenu`），短按仍是套用並查詢，所以編輯不能綁在一般點擊上。編輯與新增共用 `#addFavoriteModal`，`favEdit` 是 `null` 就是新增模式，否則是編輯模式（`{target, chip, index, newIndex, total}`，儲存／刪除前用 `target` 的內容在最新的清單裡重新找，多個分頁同時開著時才不會改到別顆）；編輯只改名稱／圖示／顏色／順序，`state`（篩選條件）不動，要改條件就刪了重建。編輯視窗的垃圾桶按了就直接刪，**刻意沒有二次確認**（使用者決定）；資料先寫回 localStorage，被刪的晶片再跑 `.removing` 動畫（`style.css` 的 `fav-remove`，時間要跟 `script.js` 的 `FAV_REMOVE_ANIM_MS` 一致；使用者設了「減少動態效果」就跳過），動畫結束才重畫清單。編輯與刪除只送 GA 事件（`edit_favorite`、`delete_favorite`），**不打 `/trackFavorite`**（後端白名單只收 `add`／`apply`，`favorite_events` 只統計建立與使用）。長按沒有可見提示，靠**會流動彩虹底色的提示 pill**（`FAV_EDIT_NOTICE`，「長按最愛可以編輯」）補強：有最愛、而且還沒「看過」（localStorage `wg_fav_edit_hint_seen`）就接在所有最愛後面出現。第一次新增最愛的人，從結果頁回到篩選頁就會看到它（新增是從結果頁的愛心來的，當下最愛區塊是隱藏的，所以不在新增當下提示）。「看過」＝pill 完整出現在畫面上連續滿 2 秒（載入遮罩還在、分頁在背景、最愛列被藏起來都不算），滿了才寫記號、下次載入不再出現；點一下則收合並立刻記為看過；真的開過編輯視窗也記為看過。**這是永久的提示**（原本是 2026-11-01 下線的暫時提示，2026-10-29 使用者改成給第一次新增最愛的人用）；`.fav-item` 的 `user-select:none`／`-webkit-touch-callout:none` 是防 iOS 長按選字，別拿掉。**最愛晶片的彩虹底色是永久保留的**（使用者 2026-10-29／30 做了四顆限時彩虹色票：鮮豔與奶油色系各一顆不會動、一顆流動，彩蛋期間內放在選色視窗最後四格；使用者決定「只要在彩蛋期間內新增最愛、之後沒清除記憶，就永久保有彩虹底色」）。2026-11-17 彩蛋結束後，選色視窗裡的色票與切換機制（`index.html` 的 `.pride-only`／`.pride-replaced`、`style.css` 的 `#favColor-*` 彩虹色票樣式）已刪除，選色視窗只剩原本的深綠、棕、金、青；**但晶片的 `.fav-rainbow`／`.fav-rainbow-flow`／`.fav-cream`／`.fav-cream-flow` 樣式、`--rainbow-stops`／`--rainbow-cycle`／`--cream-rainbow-stops`／`--cream-rainbow-cycle` 變數、`script.js` 的 `FAV_RAINBOW_CLASSES` 都要留**，不然已存成彩虹的最愛會失去底色。這四個值（`rainbow`、`rainbow-flow`、`cream`、`cream-flow`）不是色碼，晶片不設 inline 背景、改加 class；都是 **45° 斜紋**（`135deg` 漸層），流動的位置寫死成一個循環、水平每 90px 重複，平移 90px 無縫接回，**stops 與 cycle 是同一組顏色，改色要一起改**。選色視窗對不到色票的舊值（彩虹、已過期的紅綠斜紋）編輯時整組不勾、儲存沿用原值，改選別的顏色就回不去；`checkFavoriteRadio` 只比對看得見的色票（`isFavoriteRadioShown`），避免新增模式把新最愛偷偷存成藏起來的顏色。

## 清除記憶分兩顆按鈕

**清除記憶分兩顆按鈕**（通知頁最下面 `#quickLinksSheet` 的「清除記憶」，排在主題切換鈕後面、官網連結前面；2026-10-29 從設定列搬過來，設定卡整張已移除→ `#clearMemoryModal`，`script.js` 的 `FILTER_MEMORY_KEYS`）：「清除篩選記憶」清勾選條件（`wg_selected_*`）、常用排序（`wg_*_clicks`）、分店地區展開狀態（`wg_zone_states`）後重新整理；「清除我的最愛」只清 `wg_favorites` 並重畫最愛列（不重新整理）。兩顆都沒有二次確認（視窗本身就是確認）。**不再整個 `localStorage.clear()`**：`wg_client_id`（清掉會讓同一個人在最愛統計裡變成新使用者）、`wg_remind_minutes`、`wg_theme`（主題偏好）、`wg_fav_edit_hint_seen`、`wg_debug_force_pwa` 都保留。新增「篩選記憶」類的 localStorage key 時要記得加進 `FILTER_MEMORY_KEYS`。GA 事件 `clear_memory` 帶 `memory_type`（`filters`／`favorites`）。

## 深色模式

**深色模式**（使用者 2026-10-29 決定）：預設淺色、**不跟隨系統設定**。通知頁最下面（`#quickLinksSheet`）有切換鈕 `#themeToggleBtn`，目前是淺色就顯示「深色模式」（月亮）、目前是深色就顯示「淺色模式」（太陽），位置在「清除記憶」前面。選了深色才在 localStorage 留下 `wg_theme=dark`，換回淺色就清掉 key；它是偏好、不是篩選記憶，清除記憶不會動它。運作方式：
- `theme-init.js`（`index.html` 的 `<head>` 同步載入）開頁時讀 `wg_theme`，在 `<html>` 貼 `data-theme="dark"`，趕在第一次繪製前，才不會先閃白（CSP 不允許 inline script，所以是獨立檔）。切換由 `script.js` 的 `themeToggleBtn` 處理，送 GA 事件 `toggle_theme`（帶 `theme`）。
- `style.css` 最後面的 `html[data-theme="dark"]` 區塊翻轉 CSS 變數、並覆寫寫死的顏色。`--navy` 同時當「底色」與「文字／邊框色」，所以另開 `--navy-ink`（淺色同 navy、深色變亮）給文字與邊框用；`--chart-tip` 是圖表提示框底色。**新增寫死的顏色（hex、rgba）時要回頭看深色長怎樣**；近黑色的底色（最愛可選 `#2b2b2b`）要有外框才看得見。
- 圖表（Chart.js）畫在 canvas、吃不到 CSS：顏色由 `common.js` 的 `chartTheme()` 讀 CSS 變數（有快取），option 用函式（scriptable）傳；切換時 `retintCharts()` 清快取並讓所有圖表重畫，不用重建。**新增圖表時顏色不要寫死 hex**，用 `() => chartTheme().xxx`。
- `#loadingOverlay` 的 inline `<style>` 是 `var(--paper,#fff)`，不能寫回白色，否則深色載入時整頁會先白一下。
- 只有 `index.html` 載入 `theme-init.js`；`admin.html`、`403.html`、`404.html` 一律淺色（沒檢查過它們在深色下的樣子；403 對海外 IP 也載不到這支腳本）。
- 切換有 0.3 秒的顏色淡入淡出：`script.js` 在 `<html>` 暫時加 `theme-switching`（約 0.4 秒後移除），`style.css` 最後用 `!important` 的 transition 讓全站一起過場；不常駐（免得干擾平常的 hover 與條紋動畫），`prefers-reduced-motion` 時不做。圖表是 canvas，換色是瞬間的，不跟著淡入淡出。
