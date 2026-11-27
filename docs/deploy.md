# 部署流程與注意事項

> CLAUDE.md 只留摘要與地雷；這份是現行完整說明。改部署設定、手動部署、或新增不該公開的檔案之前先讀。

**日常部署＝push 到 `main` 就好。** 靜態站（Pages）與 Worker 都已設定 Cloudflare 自動部署（細節見下面兩段），push 完不需要再手動部署（`wrangler deploy`、`pages deploy` 只在緊急、要不經 Git 立刻上線時才用），也不需要事後輪詢 `wrangler deployments list`、等建置完成來確認部署狀態（要驗證線上行為時再查）。

**靜態站（Cloudflare Pages `worldgym`，https://worldgym.pages.dev）：push 到 `main` 就會自動部署。** 這個 Pages 專案連了 GitHub（`LionsKao/worldgym`），生產分支是 `main`、自動部署開著，Cloudflare 會從 Git 抓該 commit 的內容、在 repo 根目錄建置（沒有 build 指令，`functions/` 會一起打包）。所以：
- 發布的是**已 push 的 commit**，不是本機的工作目錄，不會夾帶未 commit 的檔案。
- 沒 push 的 commit 在 Dashboard 按「Retry deployment」會失敗（`not our ref`），因為 Cloudflare 抓不到。
- Pages 的 D1 綁定（`DB`）設在 Dashboard 的 Production 環境，要改綁定需重新部署才生效。

**Worker API（`worldgym-api`）也是 push 到 `main` 就自動部署（Cloudflare Workers Builds）。** 設定在 Dashboard → Workers 和 Pages → worldgym-api → 設定 → 建置：Git 存放庫 `LionsKao/worldgym`、生產分支 `main`、根目錄 `worker`、部署指令 `npx wrangler deploy`、監看路徑 `*`（**任何**檔案有變動的 push——包含只改前端的——都會觸發一次 Worker 建置，約 15 秒到 2 分鐘）；「非生產分支的組建」有開（推到其他分支只會用 `wrangler versions upload` 建預覽版本，不影響線上）。Dashboard 的部署紀錄裡，標「建置 ⎇ main」的是 Git 觸發、標「已手動部署 / Wrangler」的是用指令部署。所以：
- **push 到 `main` ＝ 同時部署 Pages 與 Worker**，沒有「只 push、先不部署 Worker」這個選項。想先不上線，就推到別的分支，或晚點再 push。
- Worker 程式碼與 D1 migration 是分開的：自動部署**不會**跑 migration。改了 schema 要先 `wrangler d1 execute ... --remote --file=migrations/xxx.sql`（或確保新舊程式碼都相容），再 push。
- 手動部署只在要「不經 push、立刻上線」時用：
```bash
cd worker && npm run deploy     # 部署 API (wrangler deploy)
```

**緊急/手動部署 Pages（不經 Git）**：一定要在 repo **根目錄**執行，這種部署發布的是**當下工作目錄**的檔案（含還沒 commit 的），部署前先 `git status` 確認乾淨：
```bash
worker/node_modules/.bin/wrangler pages deploy . --project-name worldgym --branch main
```
**不要在 `hosting/` 下執行 `pages deploy ..`**：wrangler 是用「目前工作目錄」下的 `functions/` 找 Pages Functions，不是用部署目錄；在 `hosting/` 執行會找不到 `functions/`，整份 Functions（`_middleware.js` 的台灣 IP 限制、`index.js` 的伺服器端注入）都不會被打包上線。部署後可到 Dashboard → worldgym → 部署，確認該次部署有 Functions。（`hosting/package.json` 的 `deploy` 腳本就是在根目錄執行。）

Worker tail logs: `cd worker && npm run tail`

wrangler 的 OAuth 權杖過期後，第一次 `d1 execute --remote` 會回 `code: 7403`（not authorized）：先跑一次 `npx wrangler whoami` 讓它換發權杖再重試，不是權限被撤銷；套用 migration 檔要加 `--yes`，沒加不會套用。

## 部署注意

`hosting/wrangler.jsonc` 是另一套 Workers Assets 設定（`name: "worldgym-web"`），它對應的 Worker（`worldgym-web.lions2100.workers.dev`）已刪除、不再使用；它跟 `worldgym.pages.dev` 是互相獨立的兩個部署目標，且沒有 `functions/_middleware.js` 的台灣 IP 限制。不要用 `npx wrangler deploy` 部署到它。

**Pages 會把整個 repo 根目錄當成靜態資源發布，而且不會套用 `.assetsignore`**（那是 Workers Assets 的機制，Pages 沒有這個功能）。所以 `worker/`、`hosting/`、`docs/`、`*.md`、`.claude/`、`.gitignore` 這類不屬於網站的檔案，是靠 `functions/_middleware.js` 的 `isBlockedPath()` 一律回 404 擋掉（路徑先 decode 再比對，擋百分比編碼繞過）。新增不該公開的資料夾或檔案類型時，要記得加進 `BLOCKED_TOP_DIRS`。手動部署時，`worker/.dev.vars` 這類密鑰檔也會被上傳（雖然讀不到），部署前仍要確認它不在工作目錄裡。
