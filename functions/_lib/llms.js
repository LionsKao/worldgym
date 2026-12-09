import { SITE_ORIGIN } from "./ssrConfig.js";
import { branchPageUrl } from "./branchUrl.js";
import { getBranchesWithSchedule } from "./scheduleBranches.js";
import { cachedTextResponse } from "./util.js";

// 連結文字裡的 Markdown 特殊字元要跳脫（反斜線、[、]），避免分店名稱破壞連結語法；
// 目前分店名稱都沒有這些字元，仍然防禦。
function escapeLinkText(text) {
  return String(text).replace(/[\\\[\]]/g, (ch) => "\\" + ch);
}

// 地區顯示順序（北 → 中 → 南 → 東）；清單外的新地區自動接在最後，不漏列。
const REGION_ORDER = [
  "基隆", "台北", "新北", "桃園", "新竹", "苗栗",
  "台中", "彰化", "南投", "雲林", "嘉義", "台南",
  "高雄", "屏東", "宜蘭", "花蓮",
];

// 依縣市地區分組輸出分店索引，方便 LLM 按地區查找；每筆連結文字維持與分店頁 <title> 一致且保留地區名，
// 避免單獨擷取某一列時遺失縣市資訊。Markdown 裡的 & 維持純 &（不是 &amp;）。
function renderBranchSection(branches) {
  const byRegion = new Map();
  for (const b of branches) {
    if (!byRegion.has(b.region)) byRegion.set(b.region, []);
    byRegion.get(b.region).push(b);
  }
  const orderedRegions = [
    ...REGION_ORDER.filter((r) => byRegion.has(r)),
    ...[...byRegion.keys()].filter((r) => !REGION_ORDER.includes(r)),
  ];
  const sections = orderedRegions.map((region) => {
    const lines = byRegion.get(region).map(
      ({ code, slug, name }) =>
        `- [${escapeLinkText(`${name}分店（${region}）團體課表`)}](${branchPageUrl(slug, code)})`
    );
    return `### ${escapeLinkText(region)}\n\n${lines.join("\n")}`;
  });
  return `\n## 分店課表\n\n${sections.join("\n\n")}\n`;
}

// 動態 /llms.txt：靜態 llms.txt 的內容 + 「## 分店課表」索引（現在有團體課表的分店，依地區分組、同地區內依短代碼順序，
// 資料來源與 sitemap 共用 getBranchesWithSchedule）。靜態檔取自 env.ASSETS（直接讀靜態資源，不會再進 Function），
// 文字只有一份。結果快取 30 分鐘；任何失敗（沒有 D1/ASSETS 綁定、讀不到靜態檔、逾時、查無分店、例外）回 null，
// 由呼叫端 context.next() 退回靜態 llms.txt。所有請求（不分 UA）拿到的內容完全相同。
export async function getLlmsResponse(context) {
  if (!context.env.DB || !context.env.ASSETS) return null;
  return cachedTextResponse(context, {
    name: "llms",
    label: "llms.txt",
    contentType: "text/plain; charset=utf-8",
    build: async () => {
      const [branches, assetRes] = await Promise.all([
        getBranchesWithSchedule(context.env.DB),
        context.env.ASSETS.fetch(new Request(`${SITE_ORIGIN}/llms.txt`)),
      ]);
      if (branches.length === 0 || !assetRes.ok) return null;
      const staticText = (await assetRes.text()).replace(/\s+$/, "\n");
      if (!staticText.trim()) return null;
      return staticText + renderBranchSection(branches);
    },
  });
}
