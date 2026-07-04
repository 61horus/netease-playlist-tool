/**
 * Eval 评估脚本 — 对比 LLM 分类结果 vs 人工标注标准答案
 *
 * 用法：
 *   1. 先编辑 data/eval.json，人工标注 20-30 首歌的 scenes 和 score
 *   2. 运行 node src/eval.js <apiKey>
 *   3. 终端输出：场景准确率 + 评分平均误差
 *
 * 每次改 System Prompt 后重跑此脚本，对比数值。
 */

const fs = require("fs");
const { DeepSeekProvider } = require("./classifier");
const { PATHS, SCENE_KEYS } = require("./config");
const { log } = require("./utils");

function sceneAccuracy(expected, predicted) {
  // 多标签场景：计算 Jaccard 相似度
  if (expected.length === 0 && predicted.length === 0) return 1;
  const intersection = expected.filter((s) => predicted.includes(s)).length;
  const union = new Set([...expected, ...predicted]).size;
  return union === 0 ? 1 : intersection / union;
}

function scoreError(expected, predicted) {
  return Math.abs(expected - predicted);
}

(async () => {
  const apiKey = process.argv[2];
  if (!apiKey) {
    console.log("用法: node src/eval.js <DeepSeek API Key>");
    process.exit(1);
  }

  if (!fs.existsSync(PATHS.eval)) {
    log(`未找到 ${PATHS.eval}，请先创建标注数据`, "error");
    log("模板格式：", "info");
    console.log(`
[
  {
    "id": 歌曲ID,
    "name": "歌名",
    "artist": "艺人",
    "album": "专辑",
    "duration": 时长秒,
    "year": 年份,
    "pop": 流行度,
    "scenes_expected": ["深夜·Late Night"],
    "score_expected": 9
  }
]
`);
    process.exit(1);
  }

  const cases = JSON.parse(fs.readFileSync(PATHS.eval, "utf-8"));
  if (cases.length === 0) {
    log("eval.json 为空", "error");
    process.exit(1);
  }
  log(`Eval: ${cases.length} 个测试用例`);

  const classifier = new DeepSeekProvider(apiKey);
  const results = await classifier.classify(cases);

  // 逐首对比
  let totalSceneAcc = 0;
  let totalScoreErr = 0;
  let scenePoor = 0; // 场景准确率 < 50%

  results.forEach((r) => {
    const expected = cases.find((c) => c.id === r.id);
    if (!expected) return;

    const acc = sceneAccuracy(expected.scenes_expected, r.scenes);
    const err = scoreError(expected.score_expected, r.score);

    totalSceneAcc += acc;
    totalScoreErr += err;

    if (acc < 0.5) {
      scenePoor++;
      console.log(
        `  ⚠ ${r.name}: 期望=[${expected.scenes_expected}] 实际=[${r.scenes}] 分数=${r.score}(期望${expected.score_expected})`
      );
    }
  });

  const avgSceneAcc = (totalSceneAcc / cases.length * 100).toFixed(1);
  const avgScoreErr = (totalScoreErr / cases.length).toFixed(2);

  console.log("\n═══════ Eval 结果 ═══════");
  console.log(`  场景准确率 (Jaccard): ${avgSceneAcc}%`);
  console.log(`  评分平均误差:          ${avgScoreErr}`);
  console.log(`  场景严重偏差 (<50%):    ${scenePoor}/${cases.length}`);
  console.log("════════════════════════");

  log(`Eval 完成: 场景准确率 ${avgSceneAcc}%, 评分误差 ${avgScoreErr}`, "info");
})();
