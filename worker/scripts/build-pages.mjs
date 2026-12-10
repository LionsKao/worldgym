// 發佈前打包靜態網站到根目錄 dist/（在 worker/ 下執行 npm run build:pages）：
// - 只收網站實際要公開的檔案，排除 worker/、hosting/、docs/、*.md、.claude/ 等
// - 用 wrangler 內建的 esbuild 壓縮自寫 JS／CSS（純 transform、不 bundle、保留所有跨檔全域變數名稱）
// - load-guard.js／theme-init.js／css-async.js／ga-init.js 鎖定 ES5 目標，確保舊瀏覽器仍跑得動
// - 產出後仍從 repo 根目錄執行 wrangler pages deploy dist（wrangler 會自動一起打包根目錄的 functions/）
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");

const ROOT = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const DIST = path.join(ROOT, "dist");

// 必要靜態檔案（原樣複製）
const REQUIRED_COPY_FILES = [
  "index.html",
  "admin.html",
  "403.html",
  "404.html",
  "_headers",
  "manifest.json",
  "robots.txt",
  "sitemap.xml",
  "llms.txt",
  "favicon.ico",
];

// 過渡／診斷用的選填靜態檔：存在就複製，未來刪掉也不會讓建置失敗
const OPTIONAL_COPY_FILES = [
  "sitemap-static.xml",
];

const COPY_DIRS = ["icons", "vendor"];

// 自寫 JS（不 bundle，只壓縮空白、註解與函式區域變數，頂層全域符號原名保留）
const MODERN_JS_FILES = [
  "common.js",
  "script.js",
  "admin.js",
  "voice-search.js",
  "newyear-fireworks.js",
  "sw.js",
];

// 必須在極舊瀏覽器也能執行的啟動／保險腳本（鎖 ES5，不降級也不升級語法）
const LEGACY_JS_FILES = [
  { file: "theme-init.js", required: true },
  { file: "css-async.js", required: true },
  { file: "load-guard.js", required: true },
  { file: "ga-init.js", required: false },
];

const CSS_FILES = ["style.css"];

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function copyDirRecursive(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) copyDirRecursive(src, dst);
    else if (entry.isFile()) fs.copyFileSync(src, dst);
  }
}

async function build() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  for (const rel of REQUIRED_COPY_FILES) {
    const src = path.join(ROOT, rel);
    if (!fs.existsSync(src)) throw new Error(`找不到必要檔案：${rel}`);
    fs.copyFileSync(src, path.join(DIST, rel));
  }
  for (const rel of OPTIONAL_COPY_FILES) {
    const src = path.join(ROOT, rel);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DIST, rel));
  }
  for (const dir of COPY_DIRS) {
    copyDirRecursive(path.join(ROOT, dir), path.join(DIST, dir));
  }

  let totalRawBefore = 0, totalRawAfter = 0, totalBrBefore = 0, totalBrAfter = 0;

  async function minifyFile(rel, options, required = true) {
    const src = path.join(ROOT, rel);
    if (!fs.existsSync(src)) {
      if (required) throw new Error(`找不到必要檔案：${rel}`);
      return;
    }
    const input = fs.readFileSync(src, "utf8");
    const result = await esbuild.transform(input, {
      sourcefile: rel,
      minify: true,
      charset: "utf8",
      ...options,
    });
    fs.writeFileSync(path.join(DIST, rel), result.code, "utf8");

    const inBuf = Buffer.from(input, "utf8");
    const outBuf = Buffer.from(result.code, "utf8");
    const inBr = zlib.brotliCompressSync(inBuf).length;
    const outBr = zlib.brotliCompressSync(outBuf).length;
    totalRawBefore += inBuf.length;
    totalRawAfter += outBuf.length;
    totalBrBefore += inBr;
    totalBrAfter += outBr;
    const savedPct = Math.round((1 - outBr / inBr) * 100);
    console.log(
      `  ${rel.padEnd(22)} ${formatKb(inBuf.length).padStart(9)} → ${formatKb(outBuf.length).padStart(8)}  |  br ${formatKb(inBr).padStart(7)} → ${formatKb(outBr).padStart(7)} (-${savedPct}%)`
    );
  }

  console.log("壓縮靜態資源輸出至 dist/：");
  for (const rel of MODERN_JS_FILES) {
    await minifyFile(rel, { loader: "js", target: ["es2020", "safari15"] }, true);
  }
  for (const { file, required } of LEGACY_JS_FILES) {
    await minifyFile(file, { loader: "js", target: "es5" }, required);
  }
  for (const rel of CSS_FILES) {
    await minifyFile(rel, { loader: "css", target: ["chrome100", "safari15", "firefox100"] }, true);
  }

  const totalSavedPct = Math.round((1 - totalBrAfter / totalBrBefore) * 100);
  console.log(
    `\n合計：${formatKb(totalRawBefore)} → ${formatKb(totalRawAfter)}  |  br ${formatKb(totalBrBefore)} → ${formatKb(totalBrAfter)} (-${totalSavedPct}%)`
  );
  console.log("✓ dist/ 建置完成。發佈 Pages 請在 repo 根目錄執行：worker/node_modules/.bin/wrangler pages deploy dist --project-name worldgym --branch main");
}

build().catch((err) => {
  console.error("✗ dist/ 建置失敗：", err);
  process.exit(1);
});
