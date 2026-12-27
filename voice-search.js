// 語音搜尋的比對引擎：只在使用者第一次點麥克風時才會被載入（見 script.js 的 loadVoiceSearch），
// 不計入一般頁面載入的 JS 體積。純比對＋套用，不自己碰 SpeechRecognition（生命週期在 script.js）。
// 執行環境跟 script.js 同一個全域（classic script，非 module），FILTER_GROUPS/checkedValues/
// WEEKDAY_LABEL/TIME_OPTIONS/ROOM_URL_CODE/filterOptionsSettledPromise/applyVoiceFilters/
// submitVoiceSearch/createVendorScriptLoader 都是 script.js 已經宣告好的全域，這裡直接取用、不重複定義。

// 同音異字容錯用的拼音轉換（vendor/pinyin-pro.min.js，見 matchTranscript 下方說明）：
// 跟 voice-search.js 本身平行背景載入、不等它（跟 script.js 的 loadVoiceSearch() 同一招），
// 載入期間若使用者已經講完話，matchTranscript() 會偵測 window.pinyinPro 還沒就緒、
// 自動跳過拼音比對（退回純精確字串比對，等同沒有這層容錯，不會報錯卡住）。
// 原本先選了體積小很多的 tiny-pinyin（3.5KB gzip），但實測它「用 Intl.Collator 排序做二分搜尋」
// 的設計在現代瀏覽器的 ICU 資料下對一般常用字就不準（例如「北」轉成 bao、「橋」「前」「錢」都
// 轉成 qie，對照本站真實分店名稱「站前」「北投」「板橋」都轉錯），換成內建完整字典、不依賴
// Intl.Collator 排序的 pinyin-pro（145KB gzip，準確率換來的體積代價，準確優先）。
const loadPinyinPro = createVendorScriptLoader("vendor/pinyin-pro.min.js?v=1", () => !!window.pinyinPro);
loadPinyinPro().catch((e) => console.error("pinyin-pro.min.js 載入失敗", e));

// 口語別名表，對應到 index.html 既有的 checkbox value。別名的值可以是單一 value 或陣列
// （例如「週末」同時代表六跟日）。day 刻意不含裸數字（"一".."日"）當別名 key：裸數字太容易
// 誤判（課程/分店名稱裡常有數字），一定要連「星期/週/周/禮拜」字首才算。
// 「今天」「明天」不用再列在這裡：dayBaseTerms() 已經從 WEEKDAY_LABEL 讀出一樣的 {category:"day",
// value:"today"/"tomorrow", term:"今天"/"明天"}，列在這裡只是沒有作用的重複項，只留真正的別名「今日」「明日」。
const DAY_ALIASES = {
  "今日": "today", "明日": "tomorrow",
  "星期一": "1", "週一": "1", "周一": "1", "禮拜一": "1",
  "星期二": "2", "週二": "2", "周二": "2", "禮拜二": "2",
  "星期三": "3", "週三": "3", "周三": "3", "禮拜三": "3",
  "星期四": "4", "週四": "4", "周四": "4", "禮拜四": "4",
  "星期五": "5", "週五": "5", "周五": "5", "禮拜五": "5",
  "星期六": "6", "週六": "6", "周六": "6", "禮拜六": "6",
  "星期日": "7", "星期天": "7", "週日": "7", "周日": "7", "禮拜日": "7", "禮拜天": "7",
  "週末": ["6", "7"], "周末": ["6", "7"],
};
// 「傍晚」刻意算進 18-23（晚間團課多半從 18:00 起），不是 12-17。刻意不解析「晚上七點」這種
// 精確時刻：現有篩選系統本來就只有這三個時段區間，語音也不該比手動篩選更細。
const TIME_ALIASES = {
  "早上": "0600", "早晨": "0600", "清晨": "0600", "上午": "0600",
  "中午": "1200", "下午": "1200", "午後": "1200",
  "晚上": "1800", "傍晚": "1800", "晚間": "1800", "夜晚": "1800", "夜間": "1800", "深夜": "1800",
};
const ROOM_ALIASES = { "團課": "團體教室", "團體課": "團體教室", "飛輪課": "飛輪教室", "飛輪": "飛輪教室" };
// 只在目標詞確實存在於目前課程清單時才生效（見 courseTerms），小型、可自行擴充。
const COURSE_ALIASES = {
  // 值可以是單一課名或課名陣列（「瑜伽」泛指的課，沒有叫「瑜伽」的單一課程）。「瑜珈」「瑜伽」兩種寫法都收，
  // 語音辨識兩種字都可能輸出；「陰瑜伽」「瑜伽基礎」這類有自己名稱的課，因為詞比較長會先比對，不會被這條吃掉。
  "瑜珈": ["BODYBALANCE", "CENTERGY"], "瑜伽": ["BODYBALANCE", "CENTERGY"],
  "彼拉提斯": "皮拉提斯", "皮拉提": "皮拉提斯",
  "康貝": "BODYCOMBAT", "康盃": "BODYCOMBAT", "combat": "BODYCOMBAT", "BC": "BODYCOMBAT",
  "pump": "BODYPUMP", "BP": "BODYPUMP",
  "BB": "BODYBALANCE",
  "戰鬥有氧": "BODYCOMBAT", "拳擊有氧": "BODYCOMBAT",
};
// 老師的綽號／組合：一個詞可以對應好幾位老師（值是老師名稱陣列，要跟老師 checkbox 的 value 一致）。
const TEACHER_ALIASES = {
  "破音": ["黑黑", "Shawn"],
  "鐵板燒": ["Zac Wu"],
};

// 詞彙的 value 可以是單一值或陣列（一個詞同時代表好幾個值，例如「週末」＝六＋日、「台北」＝台北所有分店）。
// 同一個詞只能有一筆：scanTerms 的「字元已被佔用就跳過」規則會讓同一個詞的第二筆永遠比對不到，所以不拆成多筆。
function aliasTerms(category, aliasMap){
  return Object.entries(aliasMap).map(([term, value]) => ({ category, value, term }));
}
// WEEKDAY_LABEL 的「一」~「日」是裸數字，單獨一個字太容易在任何句子裡剛好出現造成誤判
// （例如隨口一句「一下」的「一」就會被誤判成星期一）；只收 "today"/"tomorrow" 這兩個天生夠長
// 夠明確的詞，星期幾一律只透過下面 DAY_ALIASES 有字首的形式（「星期一」「週一」等）比對。
function dayBaseTerms(){
  return Object.entries(WEEKDAY_LABEL)
    .filter(([value]) => value === "today" || value === "tomorrow")
    .map(([value, label]) => ({ category: "day", value, term: label }));
}
function timeBaseTerms(){
  return TIME_OPTIONS.map((o) => ({ category: "time", value: o.value, term: o.label }));
}
function roomBaseTerms(){
  return Object.keys(ROOM_URL_CODE).map((value) => ({ category: "room", value, term: value }));
}
// 分店：直接讀 #branchGrid 的 DOM（index.html 寫死，頁面載入就緒），組兩條通用別名規則，
// 涵蓋「大安分店」「台北站前」這類口語說法，不用手動列舉 100 多間分店。
function branchTerms(){
  const terms = [];
  const byCity = new Map();   // 縣市 → 分店 value 陣列（給下面「每個縣市都能整區全選」用）
  const byPrefix = new Map(); // 前 2 個字 → 分店 value 陣列（給下面的同前綴分店用）
  const collect = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value); };
  document.querySelectorAll('#branchGrid input[name="branch"]').forEach((input) => {
    const label = input.nextElementSibling ? input.nextElementSibling.textContent : "";
    if (!label) return;
    const city = input.dataset.city;
    terms.push({ category: "branch", value: input.value, term: label });
    terms.push({ category: "branch", value: input.value, term: label + "店" });
    terms.push({ category: "branch", value: input.value, term: label + "分店" });
    if (city && !label.startsWith(city)) terms.push({ category: "branch", value: input.value, term: city + label });
    if (city) collect(byCity, city, input.value);
    collect(byPrefix, label.slice(0, 2), input.value);
  });
  // 「台北」「新北」「台中」「台南」「高屏」：等於按下分店區塊的「xx全選」按鈕，一個詞選起該區所有分店。
  // 直接讀各地區裡那些按鈕的 data 屬性，範圍跟按鈕完全一致（台北／新北是單一縣市，台中／台南／高屏是官方分區，
  // 台中區含彰化南投雲林、台南區含嘉義、高屏區含高雄屏東），不另外手寫一份。
  // 這種詞標 group:true，只有同一句話沒有講到該區任何單一分店時才生效（見 matchTranscript）：
  // 「台北大安分店」「台北的大安」裡的「台北」只是修飾，不能變成全選台北。
  const grid = document.getElementById("branchGrid");
  if (grid){
    grid.querySelectorAll("[data-select-all-city]").forEach((btn) => {
      const city = btn.dataset.selectAllCity;
      const values = [...grid.querySelectorAll('input[name="branch"]')].filter((i) => i.dataset.city === city).map((i) => i.value);
      if (values.length) terms.push({ category: "branch", value: values, term: city, group: true });
    });
    grid.querySelectorAll("[data-select-all-zone]").forEach((btn) => {
      const group = grid.querySelector(`.zone-group[data-zone-name="${btn.dataset.selectAllZone}"]`);
      const values = group ? [...group.querySelectorAll('input[name="branch"]')].map((i) => i.value) : [];
      if (values.length) terms.push({ category: "branch", value: values, term: btn.dataset.selectAllLabel, group: true });
    });
  }
  // 再補兩種同樣標 group:true 的整組詞（講了單一分店就不整組生效），優先順序是上面的按鈕詞 > 縣市 > 同前綴：
  // ① 每個縣市（高雄、屏東、嘉義、桃園、新竹…，頁面上每間分店都標了 data-city）：講「高雄」就選高雄全部分店。
  //    只有沒按鈕的縣市會新增；「台北」「新北」已有縣市按鈕、「台中」「台南」已有分區按鈕（範圍比縣市大，台南區含嘉義），
  //    所以「台南」仍選整個台南區，「高雄」只選高雄（不含屏東；要含屏東講「高屏」）。
  // ② 同前綴分店：好幾間分店名稱開頭相同（板橋雙十／板橋中山／板橋府中／板橋重慶、鳳山五甲／鳳山中山），
  //    講「板橋」「鳳山」就是整組一起選。前綴取前 2 個字、至少 2 間分店共用。
  // 詞若已經在 terms 裡就不再加（讓位）：可能是某間分店的名稱（「永和」「土城」本身就是一間分店，不能變成整組），
  // 也可能是前面已加的整區全選詞或縣市詞。這些詞文字、長度、類別都相同，scanTerms 只處理先排到的，
  // 所以用「目前 terms 的全部詞」一個集合判斷，不靠詞的排列順序決定誰贏。
  const taken = new Set(terms.map((t) => t.term));
  const addGroup = (term, values) => {
    if (taken.has(term)) return;
    taken.add(term);
    terms.push({ category: "branch", value: values, term, group: true });
  };
  byCity.forEach((values, city) => addGroup(city, values));
  byPrefix.forEach((values, prefix) => { if (values.length >= 2) addGroup(prefix, values); });
  return terms;
}
// 課程/老師是動態填入的，直接讀現場 DOM（呼叫端已經等過 filterOptionsSettledPromise 才會呼叫這裡）。
function courseTerms(){
  const values = new Set([...document.querySelectorAll('#courseGrid input[name="course"]')].map((i) => i.value));
  const terms = [...values].map((v) => ({ category: "course", value: v, term: v }));
  Object.entries(COURSE_ALIASES).forEach(([term, target]) => {
    const present = [].concat(target).filter((v) => values.has(v));
    if (present.length) terms.push({ category: "course", value: present, term });
  });
  return terms;
}
function teacherTerms(){
  // 首屏老師清單改為漸進渲染，正式環境直接讀 script.js 的完整 TEACHER_NAMES（免展開上千顆 DOM 節點）；
  // 測試環境（test-voice.mjs）未定義 TEACHER_NAMES 時退回讀 #teacherGrid。
  const source = typeof TEACHER_NAMES !== "undefined" && Array.isArray(TEACHER_NAMES) && TEACHER_NAMES.length
    ? TEACHER_NAMES
    : [...document.querySelectorAll('#teacherGrid input[name="teacher"]')].map((i) => i.value);
  const values = new Set(source);
  const terms = [...values].map((v) => ({ category: "teacher", value: v, term: v }));
  // 別名可以對應到好幾位老師；只收目前老師清單裡真的有的，沒有的略過，全都沒有就整個別名不生效。
  Object.entries(TEACHER_ALIASES).forEach(([term, names]) => {
    const present = names.filter((n) => values.has(n));
    if (present.length) terms.push({ category: "teacher", value: present, term });
  });
  return terms;
}
async function buildVocabulary(){
  await filterOptionsSettledPromise; // 最壞情況 6 秒內一定會 resolve
  return [
    ...dayBaseTerms(), ...aliasTerms("day", DAY_ALIASES),
    ...timeBaseTerms(), ...aliasTerms("time", TIME_ALIASES),
    ...roomBaseTerms(), ...aliasTerms("room", ROOM_ALIASES),
    ...branchTerms(), ...courseTerms(), ...teacherTerms(),
  ];
}

// 比對：全部詞彙（跨所有類別）依長度排序，由長到短、用 indexOf 掃描整句（不需要分詞，中文
// 逐字比對本來就可行）。字元一旦被較長的詞彙「佔用」，較短的詞彙就不能再用同一段文字——
// 這樣才能正確解開「台南西門」（長度 4，整段先佔走）vs 裡面碰巧也存在的「西門」（長度 2，
// 可能是另一間分店的別名）這種重疊。只有長度完全相同時才用類別優先權當 tie-break。
const CATEGORY_PRIORITY = { branch: 0, teacher: 1, course: 2, day: 3, time: 4, room: 5 };
function normalize(s){
  return s.replace(/[，,。.!！?？、\s]/g, "").toLowerCase();
}
// 跟 normalize() 同一套規則，但另外記下「正規化後每個字元對應原句的第幾個字元」，
// 比對出來的範圍才能換回原句的位置（結果頁把原句裡聽懂的關鍵字標出顏色用）。
function normalizeWithMap(s){
  let text = "";
  const map = [];
  for (let i = 0; i < s.length; i++){
    if (/[，,。.!！?？、\s]/.test(s[i])) continue;
    const lower = s[i].toLowerCase();
    text += lower;
    for (let k = 0; k < lower.length; k++) map.push(i);
  }
  return { text, map };
}
// 掃一遍：全部詞彙（跨所有類別）依長度排序，由長到短、用 indexOf 掃描整句（不需要分詞，中文
// 逐字比對本來就可行）。字元一旦被較長的詞彙「佔用」，較短的詞彙就不能再用同一段文字——
// 這樣才能正確解開「台南西門」（長度 4，整段先佔走）vs 裡面碰巧也存在的「西門」（長度 2，
// 可能是另一間分店的別名）這種重疊。只有長度完全相同時才用類別優先權當 tie-break。
// text／vocabTerms 的 term 都要是呼叫端已經轉換好（normalize 或轉拼音）的最終字串。
// boundaries（選填）：允許的切點位置集合；有給的話，比對的起點與終點都必須落在切點上。拼音比對用它，
// 限制只能從「一個字的開頭」比到「一個字的結尾」：不然「板橋」(banqiao) 會從 ban|qiao 中間切進去，
// 誤中老師「安起」(anqi)。
// vocabTerms 的項目可以帶：
//   inner（選填）：詞自己的音節切點（不含頭尾）相對詞開頭的位置集合；有帶的話，比對範圍裡句子的切點
//     必須跟它完全一致。不然兩個音節接起來剛好等於另一個字的單一音節時會撞到：吉安 (ji|an) 的拼音
//     jian 會被任何念 jian 的字（健／間／見）誤中。
//   rankLen（選填）：排序用的原詞長度（拼音比對時用原字數，不是轉成拼音後的字母數，避免 2 字老師
//     「恬恬」tiantian 8 字母排在 2 字分店「天母」tianmu 6 字母甚至更長的分店前面）。
// canAccept（選填）：額外過濾回呼 (start, end) => boolean；拼音比對用它避開已被精確比對覆蓋或會橫切
// 精確詞的片段。
function scanTerms(text, vocabTerms, boundaries, canAccept){
  const vocab = vocabTerms
    .filter((t) => t.term.length > 0)
    .sort((a, b) =>
      ((b.rankLen ?? b.term.length) - (a.rankLen ?? a.term.length))
      || CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category]
      || b.term.length - a.term.length
    );

  const claimed = new Array(text.length).fill(false);
  // 六個類別名稱直接從 FILTER_GROUPS（script.js 的全域）生出來，不要在這裡另外手寫一份固定清單——
  // 兩邊各自維護的話，FILTER_GROUPS 哪天真的改動，這裡忘記同步更新就會讓 matched[name] 變 undefined。
  const matched = Object.fromEntries(FILTER_GROUPS.map((name) => [name, new Set()]));
  const groups = []; // group:true 的詞（整區全選）先不直接算，交給 matchTranscript 決定
  const spans = [];  // 每個成功比對的範圍 { start, end, group }（group 是整區全選詞的 value 陣列，其餘 null）

  vocab.forEach(({ category, value, term, group, inner }) => {
    let from = 0;
    let idx;
    while ((idx = text.indexOf(term, from)) !== -1){
      from = idx + 1;
      const end = idx + term.length;
      if (boundaries){
        if (!(boundaries.has(idx) && boundaries.has(end))) continue;
        if (inner){
          let sameSplit = true;
          for (let i = idx + 1; i < end; i++){
            if (boundaries.has(i) !== inner.has(i - idx)){ sameSplit = false; break; }
          }
          if (!sameSplit) continue;
        }
      }
      if (canAccept && !canAccept(idx, end)) continue;
      let overlap = false;
      for (let i = idx; i < end; i++){ if (claimed[i]){ overlap = true; break; } }
      if (overlap) continue;
      for (let i = idx; i < end; i++) claimed[i] = true;
      spans.push({ start: idx, end, group: group ? value : null });
      if (group) groups.push(value);
      else [].concat(value).forEach((v) => matched[category].add(v));
    }
  });
  return { matched, groups, spans };
}
// 拼音比對只當作精確比對的補強：門檻刻意設 4 個字母（約兩個音節）以上才收，太短的拼音
// （例如兩三個字母）在任意一段話裡剛好出現的機率高，容易誤判成不相關的分店/課程/老師。
const MIN_PINYIN_TERM_LEN = 4;
// 純中文的詞至少要有 2 個字（2 個音節）才參加拼音比對；字母數門檻擋不住單音節的長拼音（xuan、zhuang…）。
const MIN_PINYIN_SYLLABLES = 2;
function matchTranscript(transcript, vocabTerms){
  const { text, map } = normalizeWithMap(transcript);
  const normalizedVocab = vocabTerms.map((t) => ({ ...t, term: normalize(t.term) }));
  const { matched, groups, spans: textSpans } = scanTerms(text, normalizedVocab);

  // 同音異字容錯：語音辨識把字聽成同音的別字時（例如「熊大」聽成「雄大」），上面的精確字串
  // 比對比不出來；多轉一層拼音（vendor/pinyin-pro.min.js）再比對一次，兩次結果取聯集，不影響
  // 精確比對原本就比得到的結果。pinyin-pro 還沒載入完成時直接跳過這段、退回純精確比對
  // （跟沒有這層容錯以前行為相同，不報錯）。traditional:true 對應本站內容全是繁體中文；
  // 轉出來的英文（分店/課程裡混的 BODYCOMBAT 之類）pinyin-pro 不會自動轉小寫，這裡額外
  // .toLowerCase() 一次，跟 normalize() 的大小寫規則一致。
  if (window.pinyinPro){
    const pinyinOpts = { toneType: "none", traditional: true };
    const toPinyin = (s) => window.pinyinPro.pinyin(s, { ...pinyinOpts, type: "string", separator: "" }).toLowerCase();
    // 逐字的拼音（每個字元一個元素，接起來等於整串轉換的結果）：用來把拼音比對到的範圍換回句子的第幾個字。
    const syllables = window.pinyinPro.pinyin(text, { ...pinyinOpts, type: "array" }).map((s) => s.toLowerCase());
    const pinyinText = syllables.join("");
    // 純中文的詞另外記下自己的音節切點（inner，見 scanTerms）。夾有英文的詞（小Ben）英文字母在逐字拼音裡
    // 每個字母各算一個元素，跟句子裡的中文音節切法對不上，所以不核對切點，只比起點與終點。
    const HAN_ONLY = /^[一-鿿]+$/;
    const syllableSplit = (s, joined) => {
      if (!HAN_ONLY.test(s)) return null;
      const parts = window.pinyinPro.pinyin(s, { ...pinyinOpts, type: "array" }).map((x) => x.toLowerCase());
      if (parts.length !== s.length || parts.join("") !== joined) return null;
      const inner = new Set();
      let at = 0;
      parts.slice(0, -1).forEach((x) => { at += x.length; inner.add(at); });
      return inner;
    };
    // 兩種詞不參加拼音比對，都是因為拿它們的拼音去比，只會撞到句子裡不相干的字：
    // ① 純英文／數字的詞（老師 Bang、BODYPUMP、SOGO、別名 pump）：它們的「拼音」就是自己，
    //    撞到的是中文音節的巧合（「請幫我找…」的「幫」bang 會誤中老師 Bang）。講的就是英文，精確比對本來就比得到。
    //    夾有中文的（小Ben、翔翔H）仍照轉。
    // ② 只有一個字的中文名字（老師「炫」「軒」，xuan）：門檻 MIN_PINYIN_TERM_LEN 是算字母，單音節的長拼音
    //    （xuan、zhuang、shuang…）會漏網，任何念 xuan 的常用字（選／宣／玄）都中，「我想選課」就變成查老師炫。
    //    真的講「炫」，精確比對照樣比得到。
    const pinyinVocab = normalizedVocab
      .filter((t) => /[^\x00-\x7f]/.test(t.term))
      .filter((t) => !HAN_ONLY.test(t.term) || t.term.length >= MIN_PINYIN_SYLLABLES)
      .map((t) => { const term = toPinyin(t.term); return { ...t, term, rankLen: t.term.length, inner: syllableSplit(t.term, term) }; })
      .filter((t) => t.term.length >= MIN_PINYIN_TERM_LEN);
    // starts[i]：第 i 個字的拼音從 pinyinText 的第幾個字母開始；boundaries：所有「字的邊界」（每個字的開頭＋整串結尾），
    // 拼音比對只能從邊界比到邊界，不能從一個字的中間切進去。
    const starts = [];
    let pos = 0;
    syllables.forEach((s) => { starts.push(pos); pos += s.length; });
    const boundaries = new Set([...starts, pos]);
    const codePoints = [...text];
    const hasCharMap = syllables.length === codePoints.length;
    const charOffsets = [];
    if (hasCharMap){
      let uPos = 0;
      codePoints.forEach((ch) => { charOffsets.push([uPos, uPos + ch.length]); uPos += ch.length; });
    }
    const pinyinToTextRange = (start, end) => {
      let first = -1;
      let last = -1;
      for (let i = 0; i < starts.length; i++){
        if (starts[i] < end && starts[i] + syllables[i].length > start){ if (first < 0) first = i; last = i; }
      }
      return first >= 0 ? [charOffsets[first][0], charOffsets[last][1]] : null;
    };
    // 拼音只補精確比對沒聽懂的字：候選片段不能橫切進已命中的精確詞中間（例：「今天天母」的「天天」
    // 切開「今天」與「天母」而誤中老師「恬恬」），也不能整段都在已被精確比對覆蓋的範圍內（例：「大佑」
    // 再誤中大有分店、「浩浩」拉進好豪）；但整段包住較短精確詞且涵蓋未命中字仍放行（例：「台南西悶」→ 台南西門）。
    const exactSpans = textSpans.slice();
    const canAcceptPinyin = hasCharMap ? (start, end) => {
      const range = pinyinToTextRange(start, end);
      if (!range) return false;
      const [cStart, cEnd] = range;
      let covered = 0;
      for (const es of exactSpans){
        if (cEnd <= es.start || cStart >= es.end) continue;
        if (cStart <= es.start && es.end <= cEnd) covered += es.end - es.start;
        else return false;
      }
      return covered < cEnd - cStart;
    } : null;
    const pinyinScan = scanTerms(pinyinText, pinyinVocab, boundaries, canAcceptPinyin);
    FILTER_GROUPS.forEach((name) => { pinyinScan.matched[name].forEach((v) => matched[name].add(v)); });
    groups.push(...pinyinScan.groups);
    if (hasCharMap){
      pinyinScan.spans.forEach(({ start, end, group }) => {
        const range = pinyinToTextRange(start, end);
        if (range) textSpans.push({ start: range[0], end: range[1], group });
      });
    }
  }

  // 明確講到的單一分店／課程／老師（還沒加入整區全選與同前綴的整組分店）：script.js 用它替常用排序
  // （wg_*_clicks）各加一次，跟使用者手動點選一樣。整組詞不算，因為手動按「xx全選」也不會加。
  const named = { branch: [...matched.branch], course: [...matched.course], teacher: [...matched.teacher] };

  // 整區全選（「台北」「台中」…）：這句話已經講到該區的某間分店，就只算那間，不整區全選。
  groups.forEach((values) => {
    if (!values.some((v) => matched.branch.has(v))) values.forEach((v) => matched.branch.add(v));
  });

  // 聽懂的範圍換回原句的位置（整區全選詞即使因為講了單一分店而沒全選，「台北」這個詞本身也算聽懂了，照樣標色）；
  // 相鄰或重疊的合併成一段。
  const ranges = textSpans
    .map((s) => [map[s.start], map[s.end - 1] + 1])
    .sort((a, b) => a[0] - b[0]);
  const spans = [];
  ranges.forEach(([start, end]) => {
    const prev = spans[spans.length - 1];
    if (prev && start <= prev[1]) prev[1] = Math.max(prev[1], end);
    else spans.push([start, end]);
  });

  return { matched: Object.fromEntries(Object.entries(matched).map(([k, v]) => [k, [...v]])), spans, named };
}

// 三種結果，對應語音搜尋「不經確認直接動作」的三個出口：
//   "no-match"    完全沒聽懂任何類別 → 不碰任何 checkbox，script.js 顯示「聽不懂」提示。
//   "insufficient" 聽懂了一些、但沒有分店或老師（跟 isSearchValid() 同一條規則）→ 套用聽懂的
//                  部分到 checkbox（讓使用者接著手動補完），但不送出查詢。
//   "submitted"    有分店或老師 → 套用＋直接送出查詢，完全不經確認。
//   "cancelled"    比對這段期間這一輪已經過期（被 script.js 的 cancelVoiceSearch() 取消）→ 什麼都不套用、不送出。
// isCurrent：script.js 的 runVoiceProcessing 傳進來，回傳這一輪是不是還是最新的一輪。buildVocabulary() 要等篩選選項，
// 是比對期間唯一的非同步空檔，取消只可能發生在那裡，所以只在它之後檢查一次，過期就什麼都不套用、不送出。
// onMatched：選用。比對到東西、套用／送出之前呼叫一次，參數是聽懂的範圍 [[start, end], ...]（原句的字元位置，
// 已合併排序），結果頁用它把原句裡的關鍵字標色。一定要在 submitVoiceSearch 之前呼叫，因為送出會同步讀它。
async function applyTranscript(transcript, isCurrent, onMatched){
  const vocab = await buildVocabulary();
  if (!isCurrent()) return "cancelled";
  const { matched, spans, named } = matchTranscript(transcript, vocab);
  const hitAny = FILTER_GROUPS.some((name) => matched[name].length > 0);
  if (!hitAny) return "no-match";
  onMatched?.(spans);

  // room 語音沒提到的話，保留使用者目前已勾選的（room 本來就有「團體教室」預設值、不列入 isSearchValid()）。
  // 例外：講了課程或老師、沒講教室時，兩種教室都選——課程、老師名稱本身已經夠精準（BODYPUMP 只在團體教室、
  // EOXi 只在飛輪教室，老師也可能兩種教室都教），再用預設的團體教室限制，只會漏掉飛輪課，
  // 也不用維護「哪些課／老師只開在飛輪」的清單。只講分店、星期、時段不算（範圍太大，維持預設團體教室）。
  let room = matched.room.length ? matched.room : checkedValues("room");
  if (!matched.room.length && (matched.course.length || matched.teacher.length)) room = Object.keys(ROOM_URL_CODE);
  const state = { ...matched, room };
  const sufficient = matched.branch.length > 0 || matched.teacher.length > 0;
  if (sufficient){
    window.submitVoiceSearch(state, named);
    return "submitted";
  }
  window.applyVoiceFilters(state, named);
  return "insufficient";
}

window.WGVoiceSearch = { applyTranscript };
