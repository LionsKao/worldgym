import { todayIsoTaipei, addDaysIso } from "./util.js";
import { ACTIVE_BRANCHES } from "./branches-seed.js";

// 只收營業中的分店：關店的分店就算 D1 還有舊資料也查不到。
const KNOWN_BRANCH_SLUGS = new Set(ACTIVE_BRANCHES.map((b) => b.slug));

// 近窗（正常班）是今天到 +NORMAL_DAYS_AHEAD 天；functions/_lib/scheduleBranches.js 也用這個值
// 判斷「現在有沒有團體課表」，所以有 export，不要在別處再寫一份。
const NORMAL_DAYS_AHEAD = 6;
const SUBSTITUTE_DAYS_AHEAD = 14;
// course/teacher 走 SQL IN 子句，D1 每個查詢的綁定參數上限是 100（見下方 D1_PARAM_SAFETY_LIMIT）。
// 不算分店的條件最多是：課程 30 ＋ 老師 30 ＋ 教室 2 ＋ 時段的小時 18（3 個時段 × 6 小時）＝ 80，
// 再加上每個時間窗自己的日期範圍 2、星期幾 ≤ 7、指定日期 ≤ 2、LIMIT 1，最壞 92，還在上限內；
// 分店要不要下推進 SQL，看的是這之外還剩多少額度（見 queryClasses 裡的 branchPushedDown）。
const IN_LIMIT = 30;
// branch 選很多間時不會下推進 SQL（見下方 queryClasses 裡的說明），這裡只是防濫用的天花板，
// 目前總共 110 間分店，不會真的卡到使用者。
const BRANCH_LIMIT = 150;
const ROOM_VALUES = new Set(["團體教室", "飛輪教室"]);
// 前端（script.js 的 RESULT_COUNT_WARN_LIMIT=250）只要 displayedCount 超過 250 筆就整包不渲染，
// 只顯示「結果太多，請調整篩選條件」。設一個比它高一點的保險絲，篩選條件夠寬時不用真的把
// 全部符合的資料（目前全表也才 8 千多筆，但沒有理由白白浪費）都撈出來、去重、序列化、傳輸，
// 反正前端超過 250 就整包丟棄——600 對「真的 <=250 筆」的正常情況完全無感，只在超量時省事。
const RESULT_HARD_CAP = 600;
// 時段篩選：值是起始時間的 HH 開頭（跟 startTime 存的 "HHMM" 格式一致），
// 對應到該時段涵蓋的所有 HH。
const TIME_SLOT_HOURS = {
  "0600": ["06", "07", "08", "09", "10", "11"],
  "1200": ["12", "13", "14", "15", "16", "17"],
  "1800": ["18", "19", "20", "21", "22", "23"],
};

function sanitizeStringArray(value, maxLen) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const v of value) {
    if (typeof v !== "string" || v.length === 0 || v.length >= 200 || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
    if (out.length >= maxLen) break;
  }
  return out;
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
function sanitizeDateArray(value, maxLen) {
  return sanitizeStringArray(value, maxLen).filter((v) => ISO_DATE_PATTERN.test(v));
}

// 7 天內同一個「分店+星期+時間+課程+老師」的固定班表只留一筆（不顯示日期）；
// 代課(isSubstitute)不保證下週還是同一個老師，所以撈到的 8~14 天代課每一筆都保留、標示 flagged。
function buildDisplayRows(rows) {
  const normalMap = new Map();
  const subRows = [];
  rows.forEach((c) => {
    if (c.isSubstitute) {
      subRows.push(c);
    } else {
      const key = [c.branchSlug, c.dayOfWeek, c.startTime, c.className, c.teacherName].join("|");
      if (!normalMap.has(key)) normalMap.set(key, c);
    }
  });
  const out = [...normalMap.values()].map((c) => ({ c, flagged: false }))
    .concat(subRows.map((c) => ({ c, flagged: true })));
  // 依星期幾（1=一...7=日）排序，再依開始時間、最後依分店名稱排序。
  out.sort((a, b) => a.c.dayOfWeek - b.c.dayOfWeek
    || a.c.startTime.localeCompare(b.c.startTime)
    || BRANCH_NAME_COLLATOR.compare(a.c.branchName, b.c.branchName));
  return out;
}
// 分店名稱排序用的 collator 建一次重複用：這是整站最熱的端點，勾多間分店時同一星期同一時段平手很常見，
// 每次比較都用 localeCompare(…, "zh-Hant") 會一直重新解析 locale。結果與 localeCompare(b, "zh-Hant") 完全相同。
const BRANCH_NAME_COLLATOR = new Intl.Collator("zh-Hant");

function inClause(column, values, params) {
  params.push(...values);
  return `${column} IN (${values.map(() => "?").join(",")})`;
}

// SQL 的 IN 子句可以同時下好幾個，所以課程/老師/星期/教室可以全部一起下條件。
// 分店選不多時（最常見的情境，包含前端「單一縣市全選」「兩個縣市全選」按鈕）把
// branchSlug 也下推進 IN 子句，讓 D1 用 idx_classes_branch 索引直接 seek，不用把
// 所有分店的資料都讀出來再用 JS 丟掉；選到接近全部分店時 IN 子句幫助不大（篩不掉
// 什麼，還要對索引做很多次個別 seek，不見得比一次日期範圍掃描划算），且會逼近 D1
// 每查詢 100 個綁定參數的上限，這種情況才退回「撈完日期範圍＋其他篩選後在 JS 過濾」
// 的做法。
// 目前最大縣市（台北）有 21 間、兩個縣市全選（台北+新北）約 38 間，上限訂在 40
// 讓這兩種常見操作都能吃到下推優化。
const BRANCH_PUSHDOWN_LIMIT = 40;
const D1_PARAM_SAFETY_LIMIT = 95; // D1 上限是 100，留一點餘裕避免卡在邊界

// 清洗並正規化查詢條件，供 queryClasses() 與 Worker isolate 快取鍵共用同一份規則（避免兩處分歧或被任意欄位洗快取）。
function normalizeQueryState(rawState) {
  const state = rawState && typeof rawState === "object" ? rawState : {};
  const rawBranch = sanitizeStringArray(state.branch, BRANCH_LIMIT);
  const branch = rawBranch.filter((v) => KNOWN_BRANCH_SLUGS.has(v));
  // 呼叫端有指定分店但全數不在合法清單內：結果必為空，直接回空陣列，
  // 避免 branch 變空陣列而被當成「不限分店、撈全站課表」或用假值繞過 BRANCH_PUSHDOWN_LIMIT。
  if (rawBranch.length > 0 && branch.length === 0) {
    return { emptyBranch: true };
  }
  const course = sanitizeStringArray(state.course, IN_LIMIT);
  const teacher = sanitizeStringArray(state.teacher, IN_LIMIT);
  const room = sanitizeStringArray(state.room, 2).filter((v) => ROOM_VALUES.has(v));
  // 要用 Object.hasOwn：TIME_SLOT_HOURS 是普通物件，直接 TIME_SLOT_HOURS[v] 會讀到原型鏈
  // （"constructor"、"toString"、"__proto__" 都是真值），之後把 function／object 綁進 SQL 會變成 500。
  const time = sanitizeStringArray(state.time, 3).filter((v) => Object.hasOwn(TIME_SLOT_HOURS, v));
  const day = [...new Set(
    sanitizeStringArray(state.day, 7)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
  )];
  // exactDates 是前端 "今天"/"明天" 這兩個字面日期 resolve 出來的實際日期（見 script.js
  // 的 resolveQueryState），跟 day（明確勾選的星期幾）分開處理：字面上選「今天」的人
  // 只想看今天，不該連帶把 7~14 天後同星期的代課也撈出來（那是 day 才有的行為，見下面
  // skipFarWindow 的說明）。
  const exactDates = sanitizeDateArray(state.exactDates, 2);
  return { emptyBranch: false, branch, course, teacher, room, time, day, exactDates };
}

function queryClassesCacheKey(rawState, today = todayIsoTaipei()) {
  const normalized = normalizeQueryState(rawState);
  if (normalized.emptyBranch) return null;
  return JSON.stringify([
    today,
    normalized.branch.toSorted(),
    normalized.course.toSorted(),
    normalized.teacher.toSorted(),
    normalized.room.toSorted(),
    normalized.time.toSorted(),
    normalized.day.toSorted((a, b) => a - b),
    normalized.exactDates.toSorted(),
  ]);
}

async function queryClasses(db, rawState) {
  const normalized = normalizeQueryState(rawState);
  if (normalized.emptyBranch) {
    return { rows: [], fetchedCount: 0, displayedCount: 0, oldestScrapedAt: null };
  }
  const { branch, course, teacher, room, time, day, exactDates } = normalized;

  const from = todayIsoTaipei();
  const normalTo = addDaysIso(from, NORMAL_DAYS_AHEAD);
  const subFrom = addDaysIso(normalTo, 1);
  const subTo = addDaysIso(from, SUBSTITUTE_DAYS_AHEAD);

  const baseConditions = [];
  const baseParams = [];
  if (course.length > 0) baseConditions.push(inClause("className", course, baseParams));
  if (teacher.length > 0) baseConditions.push(inClause("teacherName", teacher, baseParams));
  if (room.length > 0) baseConditions.push(inClause("roomName", room, baseParams));
  if (time.length > 0){
    const hours = [...new Set(time.flatMap((v) => TIME_SLOT_HOURS[v]))];
    baseConditions.push(inClause("startHour", hours, baseParams));
  }

  // 每個時間窗的查詢，除了 baseParams（連同下推的分店）之外還有：日期範圍 2、LIMIT 1，
  // 以及星期幾與指定日期（近窗兩種都用、遠窗只用星期幾，這裡照較大的近窗算）。
  // 這些也要算進 D1 的 100 個參數上限，只算 baseParams 的話，條件塞很滿時會算出 101 個而讓 D1 報錯。
  const windowParams = 3 + day.length + exactDates.length;
  const branchPushedDown = branch.length > 0
    && branch.length <= BRANCH_PUSHDOWN_LIMIT
    && baseParams.length + branch.length + windowParams <= D1_PARAM_SAFETY_LIMIT;
  if (branchPushedDown) baseConditions.push(inClause("branchSlug", branch, baseParams));

  // 星期幾/日期篩選跟其他篩選條件分開組，因為近/遠兩個時間窗要套用不同的規則（見下面）。
  // includeExactDates=true（近 7 天窗）：明確星期幾（day）跟今天/明天的實際日期（exactDates）
  // 是 OR 關係，兩種篩選都要看得到當下這幾天的班表。
  // includeExactDates=false（8~14 天代課窗）：只看 day，不看 exactDates——今天/明天指定的
  // 是「這一天」，不代表使用者想看 7 天後同一個星期幾的代課。
  function buildDayCondition(includeExactDates) {
    const conds = [];
    const params = [];
    if (day.length > 0) conds.push(inClause("dayOfWeek", day, params));
    if (includeExactDates && exactDates.length > 0) conds.push(inClause("date", exactDates, params));
    if (conds.length === 0) return null;
    return { sql: conds.length === 1 ? conds[0] : `(${conds.join(" OR ")})`, params };
  }
  // 只選了「今天/明天」、沒有另外勾明確星期幾時，代課窗（7~14 天後）要整個跳過，
  // 不能因為 day 是空的就退回「不篩星期幾、全部代課都顯示」的預設行為。
  const skipFarWindow = exactDates.length > 0 && day.length === 0;

  // 近/遠兩個日期區間分開下 LIMIT，而不是合成一個 OR 條件共用一個 LIMIT：
  // 近 7 天（不分正常班/代課）單一個熱門星期在 100 多間分店的資料量就可能超過
  // RESULT_HARD_CAP，若跟遠區間（8~14 天，只有代課）共用同一個 LIMIT 並用
  // ORDER BY date 排序，近區間會把額度全部用完，導致遠區間本來該顯示的代課
  // （例如選星期日，下週日的代課）完全撈不到、被誤判成「沒有代課」。
  function buildWindowStmt(dateCondition, dateParams, dayCondition) {
    const conditions = [dateCondition, ...baseConditions];
    const params = [...dateParams, ...baseParams];
    if (dayCondition) {
      conditions.push(dayCondition.sql);
      params.push(...dayCondition.params);
    }
    let sql = `SELECT id, branchSlug, branchName, date, dayOfWeek, startTime, className, teacherName, roomName, isSubstitute, scrapedAt
      FROM classes WHERE ${conditions.map((c) => `(${c})`).join(" AND ")} ORDER BY date, startTime`;
    // 分店沒下推進 SQL 的少見情況（見上面 branchPushedDown 的說明）還要在 JS 端另外篩一輪，
    // 在這裡加 LIMIT 可能會在還沒篩到目標分店前就把額度用完、篩出來的結果比實際少；
    // 這種情況才不加 SQL 層的 LIMIT，靠下面對 docs 的 slice 收尾即可。
    if (branch.length === 0 || branchPushedDown) {
      sql += ` LIMIT ?`;
      params.push(RESULT_HARD_CAP);
    }
    return db.prepare(sql).bind(...params);
  }

  const branchSet = branch.length > 0 && !branchPushedDown ? new Set(branch) : null;
  function processWindowResults(results) {
    let docs = results.map((r) => ({ ...r, isSubstitute: r.isSubstitute === 1 }));
    if (branchSet) docs = docs.filter((c) => branchSet.has(c.branchSlug));
    return docs.slice(0, RESULT_HARD_CAP);
  }

  const nearStmt = buildWindowStmt("(date >= ? AND date <= ?)", [from, normalTo], buildDayCondition(true));
  let nearRaw, farRaw;
  if (skipFarWindow) {
    ({ results: nearRaw } = await nearStmt.all());
    farRaw = [];
  } else {
    const farStmt = buildWindowStmt("(date >= ? AND date <= ? AND isSubstitute = 1)", [subFrom, subTo], buildDayCondition(false));
    // 兩段時間窗用單次 db.batch() 送出，只花一次 Worker → D1 RPC 往返。
    const [nearRes, farRes] = await db.batch([nearStmt, farStmt]);
    nearRaw = nearRes.results;
    farRaw = farRes.results;
  }
  const docs = processWindowResults(nearRaw).concat(processWindowResults(farRaw));
  const fetchedCount = docs.length;

  const rows = buildDisplayRows(docs);
  const oldestScrapedAt = docs.length > 0
    ? docs.reduce((min, c) => (c.scrapedAt < min ? c.scrapedAt : min), docs[0].scrapedAt)
    : null;
  return { rows, fetchedCount, displayedCount: rows.length, oldestScrapedAt };
}

export { queryClasses, NORMAL_DAYS_AHEAD, normalizeQueryState, queryClassesCacheKey };
