# CSS 動畫檢查清單（批次 A～D 已上線；其餘是維持現狀或待維護者決定）

> 暫時的清單檔，確認並修完後整份刪除（不長期留在 `docs/`）。依據：`modern-web-guidance` 的 `motion`、`animate-to-from-top-layer`、`animate-element-entry-exit`、`same-document-transitions`、`spinner`，以及 `web-perf` 與 `frontend-design`（動畫只用來回應操作或說明狀態變化）。
> 專案規則（CLAUDE.md）已納入：所有 `:hover` 包在 `(hover:hover)`、`calc-size()` 與 JS 常數同一個式子、新增寫死顏色要看深色、`#loadingOverlay` 底色、不引入動畫函式庫。

## 0. 現有共用設定與建議

專案**沒有**共用的時長與緩動變數（唯一的 `--theme-fade` 只管主題切換）。全站 35 處 `transition` 與 9 組 `@keyframes` 都是寫死數值：

- 時長混用 `.1s`、`.15s`、`.18s`、`.2s`（另有寫成 `0.2s`）、`.25s`、`.3s`、`.4s`。
- 緩動：`ease` 約 60 處、`ease-in-out` 3 處、`ease-out` 1 處、`linear` 14 處（轉圈圈、進度環、流動斜紋，這些用 linear 是對的）。
- JS 裡有跟 CSS 時長綁死的常數：`FAV_REMOVE_START_DELAY_MS = 180`（等編輯視窗 .2s 淡出）、載入遮罩 `setTimeout(() => overlay.remove(), 200)`（對應 `#loadingOverlay.fade-out` 的 .2s）。

**建議的一組變數（待你確認，確認前不動）：**

```css
:root{
  --dur-fast:.15s;   /* hover 顏色、箭頭旋轉、tooltip、按壓回饋 */
  --dur-base:.2s;    /* 預設：顏色／淡入淡出、對話框、浮層 */
  --dur-slow:.3s;    /* 展開收合高度、主題切換、晶片收合 */
  --ease:ease;       /* 沿用現有，不換曲線，只集中管理 */
  --ease-out:cubic-bezier(.2,.8,.2,1); /* 進場、展開（選用，見 #5） */
}
```

只把現有的 `.15/.18/.2/.25/.3` 收斂成三級，**不改變觀感的前提下**：`.18s`、`.25s` 併入 `.2s`；`.1s`（按壓）保留。JS 那兩個常數改成從 CSS 讀（`getComputedStyle` 取變數）或改用 `transitionend`，避免兩邊各寫一份。

## 1. 一致性

| # | 位置 | 問題 | 建議修法 | 風險／影響 |
| --- | --- | --- | --- | --- |
| 1.1 | `style.css` 35 處 transition、`:root`（第 1 行起） | 時長與緩動全寫死，同類元件不同值：tooltip `.15s`／複製選單項 `.18s`／對話框 `.2s`；搜尋框展開 `.25s`、收合高度 `.3s` | 依第 0 節加三級時長變數，逐處換成變數 | 低。數值最多差 .05s，肉眼不可辨；不改行為 |
| 1.2 | `style.css:711` `#loadingOverlay.fade-out{ transition:opacity .2s; }`、`script.js:3857` `setTimeout(…, 200)` | 沒寫緩動，時長在 CSS 與 JS 各寫一份 | CSS 用變數；JS 改 `transitionend`（加保底逾時，載入遮罩不能卡住頁面） | 低；遮罩是載入關卡，保底逾時要留 |
| 1.3 | `script.js` `FAV_REMOVE_START_DELAY_MS = 180` | 綁死「編輯視窗淡出 .2s」 | 同 1.2，改讀變數或等對話框 `close` 後的 `transitionend` | 低 |
| 1.4 | `style.css:421` 四個檢視 `#filterForm…{transition:opacity .2s}` 與 `.modal-overlay` | 同樣是 .2s 淡入，各寫一次 | 用 `--dur-base` | 低 |
| 1.5 | `style.css:314` `.submit-btn` 的 `transform .1s` | 全站找不到任何 `:active` 或套用 `transform` 的規則，這個 transition 是空轉的（`style.css:715` `.bell-icon` 的 `transform .1s` 同理） | 見 #4.1：補上按壓回饋，或把空轉的 transition 拿掉 | 低 |

## 2. 無障礙（`prefers-reduced-motion`）

目前有顧到：搜尋框展開、選中膠囊斜紋、語音脈動與光暈與音量條、複製選單、最愛彩虹流動、主題切換、晶片收合（JS）。**沒顧到的：**

| # | 位置 | 問題 | 建議修法 | 風險／影響 |
| --- | --- | --- | --- | --- |
| 2.1 | `script.js:3208`、`3237`（`showResultView`、`showMailView`） | `window.scrollTo({behavior:"smooth"})` 完全不看減少動態效果，使用者設了還是會被平滑捲動一路帶到頂 | 改 `behavior: prefersReducedMotion() ? "auto" : "smooth"`（`prefersReducedMotion()` 已存在，`script.js:1690`） | 低；只影響設了減少動態的人 |
| 2.2 | `style.css:235/243` `.collapsible`（課程／老師展開，`max-height` 與 `height` .3s） | 展開收合是大幅位移，減少動態時沒有降級 | `@media (prefers-reduced-motion:reduce){ .collapsible{ transition:none } }`；注意 `calc-size` 與 inline `max-height` 兩條路都要套到，且 `COLLAPSIBLE_USES_CSS_SIZE` 的式子不能動 | 中；兩條實作路徑都要實測 |
| 2.3 | `style.css:201/260/300` `.custom-select-arrow`、`.more-btn i`、`.zone-toggle` 箭頭旋轉 | 180° 旋轉，減少動態時照轉 | reduce 時 `transition:none`（箭頭換向即可，不用動畫） | 低 |
| 2.4 | `style.css:596`、`570/560` `.fav-item.pressing`（scale .94）、`.fav-color-options label:hover`（scale 1.08） | 縮放在減少動態時照做 | reduce 時不縮放，保留顏色變化 | 低 |
| 2.5 | `style.css:709` `blink`（載入遮罩四個點，縮放 .8 加透明度） | 無限循環且含縮放；載入指示本身需要保留 | reduce 時只留透明度、去掉 `transform:scale`（指南：載入動畫降級而非移除） | 低 |
| 2.6 | `style.css:36` `ptr-spin`（下拉更新轉圈）、`ptr-releasing` | 轉圈是狀態指示，需保留；放手回彈 `transform .2s` 可降級 | 轉圈維持；回彈 reduce 時 `transition:none` | 低 |
| 2.7 | 閃爍檢查 | `blink` 週期 1s、每個點每秒明暗各一次，沒有超過每秒 3 次；其餘動畫都沒有快速閃爍 | 無需處理 | — |

> 指南明確說「不要全站 `animation-duration:.01ms`」，所以不建議加全站保底，採逐項降級（上表）。

## 3. 效能（web-perf：合成器友善、CLS、INP）

| # | 位置 | 問題 | 建議修法 | 風險／影響 |
| --- | --- | --- | --- | --- |
| 3.1 | `style.css:360` `voice-eq-bounce`（桌面等化器，4 根） | 動畫 `height`（觸發版面） | 改成固定高度加 `transform:scaleY()`，跟新的 iOS 音量條同一寫法 | 低；僅桌面、只在語音聆聽時 |
| 3.2 | `style.css:377` `voice-glow`、`:314` `.submit-btn` 的 `box-shadow` transition | 動畫 `box-shadow` 每幀重繪 | 光暈與環＋音量條三種效果疊在一起偏多，建議直接**移除光暈**（見 #6.1）；若保留，改成偽元素只動畫 `opacity` | 低；只在錄音 6 秒內 |
| 3.3 | `style.css:105` `.search-wrap` 的 `flex-grow` transition | 動畫 flex 尺寸（版面） | 只有一顆搜尋框、範圍小，可接受；若要改，用 `clip-path` 或固定寬度加 `transform` 展開 | 中（改動大於收益）；建議不動，列為已知 |
| 3.4 | `style.css:235/243` `.collapsible`（`max-height`／`height`）、`:620` `fav-remove`（`max-width`、padding、margin） | 動畫版面屬性 | 展開收合與晶片收合都是刻意要讓旁邊元素補位，沒有 transform 能做到；`calc-size()` 路徑已是最佳解。建議不動，列為已知 | — |
| 3.5 | `style.css:817-820` `html.theme-switching *`（含 `::before`、`::after`，`!important`） | 切換主題時對**全站所有元素**同時做 4 個屬性的 transition，頁面有數百顆膠囊，是全站最重的一次動畫（INP） | 只在切換瞬間存在（約 .4s），可接受；若要減輕，改用 View Transitions 的整頁交叉淡化（見 #7.2） | 中；現狀可用 |
| 3.6 | `will-change`、`content-visibility` | 全站**沒有**使用 `will-change`（沒有濫用） | 無需處理 | — |
| 3.7 | `style.css:161` 選中膠囊斜紋 `pill-stripes`（`transform`，無限循環）、`:614` `fav-rainbow` | 只動畫 `transform`，在合成器上，但**每顆選中的膠囊各跑一個無限動畫**，勾很多時同時數十個 | 見 #6.2 | — |
| 3.8 | CLS | 展開收合、檢視切換都靠 `hidden` class 與 opacity，沒有動畫造成非預期位移；`.collapsible` 收合高度固定（160/240px），不會跳 | 無需處理 | — |

## 4. 缺少回饋

| # | 位置 | 問題 | 建議修法 | 風險／影響 |
| --- | --- | --- | --- | --- |
| 4.1 | 全站 `:active` | 沒有任何 `:active` 規則：按鈕按下去沒有按壓回饋（只有最愛晶片長按有 `.pressing`） | 在 `(hover:hover)` 之外（觸控才需要）為 `.submit-btn`、`.modal-btn`、`.pill-btn`、`.more-btn` 加 `:active{ transform:scale(.96) }`（只在 no-preference） | 低；會讓按鈕手感一致。新增行為，列為建議，你選 |
| 4.2 | `.custom-select-menu`（`style.css:203`） | 自製下拉開啟 `display:none→block` 沒有任何進場 | 用 `@starting-style` 做 opacity .15s（Baseline 2024，不支援時退化成瞬間顯示，不影響功能） | 低 |
| 4.3 | `.zone-group.collapsed{display:none}`（分店區分區收合） | 展開收合分店分區是瞬間切換，跟課程／老師區（有高度動畫）手感不一致 | 套用跟 `.collapsible` 同樣的做法，或維持瞬間（分區內容多、動畫會拖慢）。**建議維持，列出讓你選** | 中 |
| 4.4 | `#mailSentOverlay`（`.mail-sent-overlay.hidden{display:none}`） | 留言送出成功的覆蓋層瞬間出現 | 淡入 .2s | 低 |
| 4.5 | 結果頁、清除篩選、複製等成功回饋 | 已有 `showPillWarning` 提示，**不需另加** | — | — |

## 5. 進場與離場

| # | 位置 | 問題 | 建議修法 | 風險／影響 |
| --- | --- | --- | --- | --- |
| 5.1 | `script.js:3219` `fadeInView()`／`style.css:421` 檢視切換 | 只有進場淡入，離場直接 `hidden`（`setHidden`） | 離場沒有動畫對這種整頁切換是常態，**建議不加**；真要加，走 #7.1 | — |
| 5.2 | `.modal-overlay`（`style.css:445`） | 有進場與離場（`@starting-style`＋`allow-discrete`＋`overlay`）。Firefox 不支援 `display` 的 discrete transition，離場會瞬間消失（專案註解已寫「退化成立刻隱藏」，屬已知） | 依指南可加 `data-closing` 備援讓 Firefox 也有離場；改動橫跨 `openModal` 與每個 `dialog.close()` 呼叫處，**風險中、收益低，建議不做** | 中 |
| 5.3 | `.modal-box` | 對話框只淡入淡出，沒有微小縮放 | 指南範例是 `scale(.9→1)`（no-preference 才縮放）。**選用，建議不加**（現狀已清楚，且少即是多） | 低 |
| 5.4 | `.hint-tooltip`／`.pill-warn-tooltip`（`style.css:429`） | 有進場與離場（opacity＋位移 6px），沒問題 | 無需處理 | — |
| 5.5 | `.reminder-row.fading-out`、`.reminder-cancel-overlay` | 有離場淡出，沒問題 | 無需處理 | — |
| 5.6 | 最愛晶片刪除 | 有收合離場動畫（`fav-remove`），減少動態時略過 | 無需處理 | — |

## 6. 過度設計（建議移除或收斂）

| # | 位置 | 問題 | 建議 | 風險／影響 |
| --- | --- | --- | --- | --- |
| 6.1 | iOS 錄音鈕：`voice-glow` 光暈 ＋ 進度環 ＋ 音量條 | 同一顆鈕三種效果同時動，進度環才是資訊 | 移除 `voice-glow`（同時解決 #3.2） | 低；只是少一層裝飾，**改變外觀**，你選 |
| 6.2 | `pill-stripes`（每顆選中膠囊的無限流動斜紋）、`fav-rainbow`（最愛彩虹無限流動） | 無限循環、同時可能數十個，干擾閱讀；斜紋已有「選中」的靜態標記作用 | 選項：（a）保留現狀；（b）斜紋只在 hover／聚焦時流動，平時靜止；（c）勾選當下跑一次就停。**這是品牌識別，不建議擅自移除**，列出讓你選 | 中；改變既有外觀 |
| 6.3 | `ptr-spin`、載入 `blink`、`fav-remove`、`copy-menu` | 都是回應操作或狀態，沒有過度 | 保留 | — |
| 6.4 | 全站 hover | hover 只做顏色與邊框變化，沒有每張卡片都浮起縮放；唯一的縮放是 `.fav-color-options label:hover`（1.08） | 保留；縮放見 #2.4 | — |
| 6.5 | 區塊進場 | 沒有「每個區塊都淡入上滑」，也沒有 scroll-driven | 保持 | — |

## 7. 現代作法（原生取代 JS）

| # | 位置 | 現況 | 建議 | 支援度／備援 |
| --- | --- | --- | --- | --- |
| 7.1 | 篩選頁 ↔ 結果頁 ↔ 通知頁切換（`fadeInView`、`void el.offsetHeight` 強制 reflow） | 用 JS 強制 reflow 觸發 opacity transition | 可改為 `@starting-style`（進場）取代強制 reflow，或用 View Transitions 做方向感（進入結果頁往左、返回往右，參考 `directional-navigation-transitions`） | `@starting-style`：Chrome 117／Safari 17.5／Firefox 129；View Transitions（同頁）：Chrome 111／Safari 18／Firefox 較新版。**不支援就退化成現在的瞬間切換**，不需要額外備援；**會改變切換手感，你選** |
| 7.2 | 主題切換（`theme-switching` 全站 transition） | `*` 上的 4 屬性 transition | 可改 `document.startViewTransition()` 整頁交叉淡化，省掉對全站元素的 transition | 同上；跨年煙火彩蛋用 `--theme-fade` 控制秒數，要一起評估。**改動中等，建議暫不做** |
| 7.3 | `.collapsible` 展開收合 | 已用 `calc-size()`（Chrome／Edge 129+）加 `max-height` 備援 | 已是現代作法，維持 | 已有備援 |
| 7.4 | `.modal-overlay` | 已用 `@starting-style`＋`allow-discrete`＋`overlay` | 已是現代作法，維持 | Firefox 離場無動畫（見 #5.2，已知） |
| 7.5 | 語音音量條 | JS `requestAnimationFrame` 每幀改 6 根的 `transform` | 為了隨機起伏，CSS 做不到；維持 | — |

## 修正批次（A～D 已做；第 5 點是待決定、預設不做）

1. **批次 A（無障礙，建議最先）**：#2.1 至 #2.6。
2. **批次 B（集中設定）**：第 0 節變數＋#1.1 至 #1.4（含 JS 常數改讀 CSS）。
3. **批次 C（效能小修）**：#3.1（等化器改 `scaleY`）。
4. **批次 D（回饋，改變手感，要你選）**：#4.1 按壓回饋、#4.2 下拉進場、#4.4 留言成功淡入、#1.5。
5. **你選的項目（不預設做）**：#6.1 移除光暈、#6.2 斜紋與彩虹是否收斂、#7.1 方向性切換、#7.2 主題切換改 View Transitions、#4.3 分店區分區動畫、#5.2／#5.3 對話框離場備援與縮放。

> 已知、建議不動：#3.3 搜尋框 `flex-grow`、#3.4 展開收合與晶片收合的版面動畫、#3.5 主題切換現狀、#5.1 整頁切換無離場。
