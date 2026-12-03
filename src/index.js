/**
 * 主入口 — 一键串联全流程
 *
 * npm start       完整流程：启动服务 → 登录 → 获取歌曲 → LLM 分类 → Web 界面
 * npm run resume  跳过采集和分类，直接启动 Web 界面
 * npm run fetch   仅拉取歌曲
 * npm run classify 仅 LLM 分类
 * npm run serve   仅启动 Web 界面
 */

const readline = require("readline");
const fs = require("fs");
const path = require("path");
const { exec } = require("child_process");
const { NeteaseAPI } = require("./netease");
const { DeepSeekProvider } = require("./classifier");
const { PATHS, SERVER, LLM } = require("./config");
const { log } = require("./utils");

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(a.trim()); }));
}

async function main() {
  const args = process.argv.slice(2);
  const isResume = args.includes("--resume");

  log("🎵 网易云歌单整理工具", "info");

  // ====== Resume 模式：直接启动 Web ======
  if (isResume) {
    if (!fs.existsSync(PATHS.results)) {
      log(`未找到 ${PATHS.results}，请先运行 npm start`, "error");
      process.exit(1);
    }
    startWeb();
    return;
  }

  // ====== 完整流程 ======
  const api = new NeteaseAPI();

  // Phase 1: 启动 API 服务（登录由 Web 界面扫码完成）
  log("Phase 1: 启动 API 服务", "info");
  await api.startServer();

  if (!fs.existsSync(PATHS.songs)) {
    log("正在获取歌曲...", "info");
    const songs = await api.fetchAllSongs();
    fs.writeFileSync(PATHS.songs, JSON.stringify(songs, null, 2), "utf-8");
    log(`${PATHS.songs} 已保存 (${songs.length} 首)`, "info");
  } else {
    log(`${PATHS.songs} 已存在，跳过获取。删除此文件可重新拉取。`, "info");
  }

  const songs = JSON.parse(fs.readFileSync(PATHS.songs, "utf-8"));

  // Phase 2: 分类
  if (!fs.existsSync(PATHS.results)) {
    const apiKey = await ask("DeepSeek API Key (首次使用需输入): ");
    if (!apiKey) { log("未提供 API Key，退出", "error"); process.exit(1); }

    const valid = songs.filter((s) => s.name && s.artist);
    const niche = songs.filter((s) => !s.name || !s.artist);
    log(`有效 ${valid.length} 首，元数据缺失 ${niche.length} 首`, "info");

    const batches = Math.ceil(valid.length / LLM.batchSize);
    const est = Math.round(batches * 7.5);
    log(`预计 ${batches} 批，约 ${Math.floor(est / 60)} 分 ${est % 60} 秒`, "info");

    const classifier = new DeepSeekProvider(apiKey);
    const results = await classifier.classify(valid);
    const nicheResults = niche.map((s) => ({ ...s, scenes: [], score: -1, inNiche: true }));
    const all = [...results, ...nicheResults];

    fs.writeFileSync(PATHS.results, JSON.stringify(all, null, 2), "utf-8");
    const avg = (results.reduce((s, r) => s + r.score, 0) / results.length).toFixed(1);
    log(`分类完成: ${all.length} 首，均分 ${avg}`, "info");

    // 偏好总结
    try {
      const summary = await classifier.summarizePreferences(all);
      fs.writeFileSync(PATHS.results.replace(".json", ".summary.txt"), summary, "utf-8");
      console.log("\n" + summary + "\n");
    } catch (e) { /* 总结失败不影响主流程 */ }
  } else {
    log(`${PATHS.results} 已存在，跳过分类。\n已有数据，直接启动 Web 界面（如需重新拉取/分类请删除 data/songs.json 和 data/results.json）`, "info");
    // API 服务留给 Web 界面用，不杀
  }

  // Phase 3: Web 界面
  startWeb();
}

function startWeb() {
  log("启动 Web 界面...", "info");
  const { start } = require("./server");
  start();
}

main().catch((e) => { log(e.message, "error"); console.error(e); process.exit(1); });
