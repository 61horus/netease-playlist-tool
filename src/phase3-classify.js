/**
 * 阶段 3 入口 — LLM 分类
 *
 * 用法：node src/phase3-classify.js
 * 首次运行交互式输入 DeepSeek API Key（不写盘），后续直接回车复用内存中的 Key。
 */

const readline = require("readline");
const fs = require("fs");
const path = require("path");
const { DeepSeekProvider } = require("./classifier");
const { PATHS, LLM } = require("./config");
const { log } = require("./utils");

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

(async () => {
  try {
    log("阶段 3：LLM 分类", "info");

    // 1. 加载歌曲
    if (!fs.existsSync(PATHS.songs)) {
      log(`未找到 ${PATHS.songs}，请先运行 npm run fetch`, "error");
      process.exit(1);
    }
    const songs = JSON.parse(fs.readFileSync(PATHS.songs, "utf-8"));
    log(`已加载 ${songs.length} 首歌`);

    // 2. 元数据检查：缺失 name/artist → 直接进小众歌单
    const valid = songs.filter((s) => s.name && s.artist);
    const niche = songs.filter((s) => !s.name || !s.artist);
    if (niche.length > 0) {
      log(`${niche.length} 首元数据缺失，直接进入小众歌单`, "warn");
    }
    log(`待 LLM 分类: ${valid.length} 首`);

    // 预测耗时
    const batches = Math.ceil(valid.length / LLM.batchSize);
    const estSeconds = Math.round(batches * 7.5);
    const fmt = (s) => Math.floor(s/60) + '分' + String(Math.round(s%60)).padStart(2,'0') + '秒';
    log(`预计约 ${fmt(estSeconds)}`);

    // 3. API Key
    const apiKey = await ask("DeepSeek API Key (输入后回车): ");
    if (!apiKey) {
      log("未提供 API Key，退出", "error");
      process.exit(1);
    }

    // 4. 分类（带计时）
    const startTime = Date.now();
    const timer = setInterval(() => {
      process.stdout.write(`\r    LLM 运行中… ${fmt((Date.now()-startTime)/1000)} / 预计 ${fmt(estSeconds)}`);
    }, 1000);

    const classifier = new DeepSeekProvider(apiKey);
    const results = await classifier.classify(valid);

    clearInterval(timer);
    process.stdout.write('\r' + ' '.repeat(60) + '\r'); // 清除计时行
    log(`LLM 耗时: ${fmt((Date.now() - startTime) / 1000)}`);

    // 5. 合并小众歌单
    const nicheResults = niche.map((s) => ({
      ...s,
      scenes: [],
      score: -1,
      inNiche: true,
      inCleanup: false,
    }));
    const all = [...results, ...nicheResults];

    // 6. 统计
    const nicheCount = all.filter((s) => s.inNiche).length;
    const lowScore = all.filter(s => !s.inNiche && s.score <= 3).length;
    const avgScore =
      results.length > 0
        ? (results.reduce((sum, s) => sum + s.score, 0) / results.length).toFixed(1)
        : "N/A";

    log(`分类完成: ${all.length} 首 | 小众 ${nicheCount} | ≤3 分 ${lowScore} | 均分 ${avgScore}`);

    // 8. 用户偏好总结
    log("正在生成偏好总结...");
    const summary = await classifier.summarizePreferences(all);
    console.log("\n" + "═".repeat(50));
    console.log("  🎧 你的音乐偏好");
    console.log("═".repeat(50));
    console.log(summary);
    console.log("═".repeat(50) + "\n");

    // 保存总结
    const summaryPath = PATHS.results.replace(".json", ".summary.txt");
    fs.writeFileSync(summaryPath, summary, "utf-8");
    log(`偏好总结已保存至 ${summaryPath}`);

    // 7. 写盘
    const dir = path.dirname(PATHS.results);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(PATHS.results, JSON.stringify(all, null, 2), "utf-8");
    log(`${PATHS.results} 已写入`, "info");

    // 8. trace 统计
    if (fs.existsSync(PATHS.trace)) {
      const traceData = fs.readFileSync(PATHS.trace, "utf-8").trim();
      const lines = traceData.split("\n").filter(Boolean);
      const totalTokens = lines.reduce((sum, l) => {
        const t = JSON.parse(l);
        return sum + (t.input_tokens || 0) + (t.output_tokens || 0);
      }, 0);
      const totalCost = (totalTokens / 1_000_000 * 1.5).toFixed(4); // DeepSeek ~¥1.5/M tokens
      log(`LLM 调用: ${lines.length} 次, ~${totalTokens.toLocaleString()} tokens, 估算 ¥${totalCost}`);

      const failed = lines.filter((l) => !JSON.parse(l).parsed_ok).length;
      if (failed > 0) log(`${failed} 批次存在解析失败`, "warn");
    }

    log("阶段 3 完成 🎉", "info");
  } catch (e) {
    log(e.message, "error");
    console.error(e);
    process.exit(1);
  }
})();
