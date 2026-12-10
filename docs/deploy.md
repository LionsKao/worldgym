# 部署流程與注意事項

> CLAUDE.md 只留摘要與地雷；這份是現行完整說明。改部署設定、手動部署、或新增不該公開的檔案之前先讀。

## 現況：Pages 手動壓縮部署、Worker 自動部署

- **靜態站（Cloudflare Pages `worldgym`，https://worldgym.pages.dev）：Git 自動部署目前已關閉**（避免未壓縮的 repo 根目錄直接蓋掉壓縮版 `dist/`）。發佈流程為先在 `worker/` 跑 esbuild 壓縮產出 `dist/`，再從 **repo 根目錄**手動部署（wrangler 會自動打包根目錄的 `functions/`，並套用根目錄 `wrangler.toml` 的 Production 綁定）：
  ```bash
  cd worker && npm run build:pages
  # 回到 repo 根目錄執行（先確認 git status 乾淨；PowerShell 5.1 不支援 && 請分兩行）
  worker/node_modules/.bin/wrangler pages deploy dist --branch main
  ```
- **根目錄 `wrangler.toml` 是 Pages Production 綁定的唯一來源**：含 D1（`DB`）與 Service Binding（`API -> worldgym-api`，供 `functions/api/[[path]].js` 同源代理使用）。採用 `wrangler.toml` 後，Cloudflare Dashboard 的 Pages 綁定介面為唯讀，增減綁定要改根目錄 `wrangler.toml` 並重新部署。`pages_build_output_dir` 維持 `"/"` 保留相容性，手動部署壓縮版時由 CLI 指定 `dist`。
- **Worker API（`worldgym-api`）：push 到 `main` 即自動部署（Cloudflare Workers Builds）**。設定在 Dashboard → Workers 和 Pages → `worldgym-api` → 設定 → 建置：Git 存放庫 `LionsKao/worldgym`、生產分支 `main`、根目錄 `worker`、部署指令 `npx wrangler deploy`、監看路徑 `*`（任何檔案變動的 push 都會觸發 Worker 建置，並自動依 `worker/wrangler.toml` 同步 D1／KV／AI／`[[ratelimits]]` 綁定）；非生產分支會以 `wrangler versions upload` 建預覽版本。需要不經 push 立刻上線時：
  ```bash
  cd worker && npm run deploy
  ```

## 地雷與注意事項

- **Worker 部署不會跑 D1 migration**：改了 schema 要先 `npx wrangler d1 execute worldgym-schedule --remote --file=migrations/xxx.sql --yes`（沒加 `--yes` 不會套用），或確保新舊程式相容再部署。
- **修改 `worker/package.json` 一定要同步更新 `worker/package-lock.json`**（例如 `npm install --package-lock-only`），否則 Workers Builds 跑 `npm ci` 會失敗。
- **手動部署 Pages 一定要在 repo 根目錄執行，不要在 `hosting/` 下執行**：wrangler 用「目前工作目錄」找 `functions/`，在 `hosting/` 下跑會漏掉整個 `functions/`（台灣 IP 限制、同源 `/api/*`、SSR）。
- **`hosting/wrangler.jsonc` 對應的 `worldgym-web` Worker 已刪除**：僅供本機開發，不要用 `npx wrangler deploy` 部署到它。
- **Pages 不套用 `.assetsignore`**：`build-pages.mjs` 只把網站要公開的檔案複製進 `dist/`；若改從根目錄直接發佈，非網站檔案（`worker/`、`hosting/`、`functions/`、`docs/`、`dist/`、`*.md`、`*.toml`、點開頭檔）則靠 `functions/_middleware.js` 的 `isBlockedPath()` 一律回 404 擋掉（路徑先 decode 擋百分比編碼繞過）。新增不該公開的目錄或副檔名要同步加進 `isBlockedPath()`。
- **wrangler OAuth 權杖過期**：第一次 `d1 execute --remote` 回 `code: 7403` 時，先跑 `npx wrangler whoami` 換發再重試。
- 查看即時 Worker log：`cd worker && npm run tail`。
