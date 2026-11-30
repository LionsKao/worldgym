// 淺色／深色主題初始化。必須在 <head> 同步載入（不能 defer/async）：要趕在第一次繪製前把 data-theme 貼到 <html>，
// 否則選了深色的人每次開頁都會先閃一下白。Content-Security-Policy 不允許 inline script，所以獨立成外部檔（同 ga-init.js 的理由）。
// 預設淺色（不跟隨系統設定）；只有使用者按過「深色模式」才會在 localStorage 留下 wg_theme=dark。切換按鈕與存取在 script.js。
(function () {
  var root = document.documentElement;
  var meta = document.querySelector('meta[name="color-scheme"]');
  // <meta name="color-scheme"> 跟著 data-theme 走（預設 light，深色才是 dark）：瀏覽器在 style.css 載入前就用它決定畫布底色、
  // 捲軸與表單元件的配色。data-theme 除了這裡，script.js 的切換按鈕與跨年煙火彩蛋也會改，所以用 MutationObserver 統一同步，
  // 不用每個改 data-theme 的地方各寫一份。style.css 的 html[data-theme="dark"] 仍宣告 color-scheme:dark，兩邊要一致。
  function syncColorScheme() {
    if (meta) meta.content = root.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }
  try {
    if (localStorage.getItem("wg_theme") === "dark") root.setAttribute("data-theme", "dark");
  } catch (e) { /* 取不到 localStorage（無痕、被瀏覽器擋住）就維持淺色 */ }
  syncColorScheme();
  new MutationObserver(syncColorScheme).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
})();
