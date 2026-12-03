/**
 * LLM 分类模块 — Provider 抽象 + DeepSeek 实现 + Guardrail + Trace
 *
 * 使用方式：
 *   const classifier = new DeepSeekProvider(apiKey);
 *   const results = await classifier.classify(songs);
 *
 * classify() 自动分批（50 首/批）、校验、写 trace 日志。
 */

const axios = require("axios");
const fs = require("fs");
const path = require("path");
const { LLM, SCENE_LABELS, SCENE_KEYS, PATHS } = require("./config");
const { retry, log } = require("./utils");

// ========== System Prompt ==========

function buildSystemPrompt() {
  const sceneList = SCENE_LABELS.map(
    (s) => `   - ${s.name}：${s.description}`
  ).join("\n");

  return `你是一个帮朋友整理网易云歌单的音乐爱好者。你的朋友收藏了 1000+ 首歌，太杂了，需要你帮忙分类和打分。

1. 从以下 6 个场景标签中选择合适的（可多选，[] 表示都不匹配）：
${sceneList}

2. 对每首歌打一个"留着值不值"的分数（1-10 整数）：
   - 7-10: 值得留。好歌、有回忆、会想再听、代表作级别
   - 4-6: 还行。偶尔能听，但不会主动搜来放
   - 1-3: 可以删。听完就忘、当时随手点的、听一次就够了

   评分时请注意：
   - 你是在帮朋友判断这首歌值不值得留在收藏里，不是在给 Pitchfork 写乐评
   - 偶像歌曲、说唱、网红热歌、二次元 OST 和摇滚经典、民谣一样值得高分——只要它好听、有情感价值
   - pop 是这首歌在网易云上的流行度（0-100），可以作为参考：高流行度说明有很多人喜欢，低流行度可能是隐藏宝藏。但这只是参考，不代表质量
   - 同一歌手多首歌很正常——每首歌独立判断，不要因为是"非代表作"就扣分
   - 年份只用于判断"怀旧"场景，不影响评分。新歌可以高分，老歌可以低分

返回严格 JSON 数组格式，不做任何额外说明：
[{"index":0,"scenes":["深夜·Late Night"],"score":7}, ...]`;
}

// ========== User Message ==========

function buildUserMessage(batch, startIndex) {
  const lines = batch.map((song, i) => {
    const popStr = song.pop != null ? song.pop : "?";
    return `[${startIndex + i}] ${song.name} | ${song.artist} | ${song.album || "?"} | ${song.duration || 0}s | ${song.year || "?"} | pop=${popStr}`;
  });
  return lines.join("\n");
}

// ========== Guardrail ==========

/**
 * 校验单首 LLM 分类结果。返回 { valid, error }。
 */
function validateResult(item, index, totalSongs) {
  // index 范围
  if (typeof item.index !== "number" || item.index < 0 || item.index >= totalSongs) {
    return { valid: false, error: `index ${item.index} 超出范围 [0,${totalSongs - 1}]` };
  }

  // scenes 必须是数组，且每个值在合法列表中
  if (!Array.isArray(item.scenes)) {
    return { valid: false, error: `scenes 不是数组: ${JSON.stringify(item.scenes)}` };
  }
  for (const scene of item.scenes) {
    if (!SCENE_KEYS.includes(scene)) {
      return { valid: false, error: `非法场景标签: "${scene}"` };
    }
  }

  // score 必须是 1-10 整数
  if (typeof item.score !== "number" || !Number.isInteger(item.score) || item.score < 1 || item.score > 10) {
    return { valid: false, error: `score ${item.score} 不是 1-10 整数` };
  }

  return { valid: true };
}

// ========== Trace Logger ==========

function traceLog(entry) {
  try {
    const dir = path.dirname(PATHS.trace);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(PATHS.trace, JSON.stringify(entry) + "\n", "utf-8");
  } catch (e) {
    /* trace 写盘失败不中断主流程 */
  }
}

// ========== Base Provider ==========

class BaseProvider {
  /**
   * @param {object[]} songs — [{ id, name, artist, album, duration, year, pop }]
   * @returns {Promise<object[]>} — [{ id, name, ..., scenes[], score }]
   */
  async classify(songs) {
    throw new Error("Not implemented");
  }
}

// ========== DeepSeek Provider ==========

class DeepSeekProvider extends BaseProvider {
  /**
   * @param {string} apiKey
   * @param {object} [options]
   * @param {string} [options.model='deepseek-chat']
   * @param {number} [options.batchSize=50]
   * @param {number} [options.temperature=0.1] — 低温度，分类任务不需要创造性
   */
  constructor(apiKey, options = {}) {
    super();
    this.apiKey = apiKey;
    this.model = options.model || LLM.model;
    this.batchSize = options.batchSize || LLM.batchSize;
    this.temperature = options.temperature ?? 0.1;
  }

  async classify(songs) {
    const total = songs.length;
    const batches = [];

    // 分批
    for (let i = 0; i < total; i += this.batchSize) {
      batches.push({
        index: batches.length + 1,
        songs: songs.slice(i, i + this.batchSize),
        startIndex: i,
      });
    }

    log(`LLM 分类开始：${total} 首，${batches.length} 批 (${this.batchSize}/批)`);
    const allResults = [];
    let totalFailed = 0;

    for (const batch of batches) {
      const batchResult = await this._processBatch(batch, total);
      allResults.push(...batchResult.results);
      totalFailed += batchResult.failed;
    }

    log(`LLM 分类完成：${allResults.length} 首成功，${totalFailed} 首失败`);
    return allResults;
  }

  async _processBatch(batch, totalSongs) {
    const startTime = Date.now();
    const userMsg = buildUserMessage(batch.songs, batch.startIndex);
    let retries = 0;
    let parsedOk = false;
    let results = [];
    let failed = 0;

    try {
      const response = await retry(
        () =>
          axios.post(
            LLM.deepseekEndpoint,
            {
              model: this.model,
              temperature: this.temperature,
              messages: [
                { role: "system", content: buildSystemPrompt() },
                { role: "user", content: userMsg },
              ],
            },
            {
              headers: {
                Authorization: `Bearer ${this.apiKey}`,
                "Content-Type": "application/json",
              },
              timeout: 60000,
            }
          ),
        {
          retries: 3,
          label: `LLM 批次 ${batch.index}/${Math.ceil(totalSongs / this.batchSize)}`,
        }
      ).catch((e) => {
        retries = e._retries || 3;
        throw e;
      });

      const content = response.data?.choices?.[0]?.message?.content || "";
      const usage = response.data?.usage || {};

      // 尝试解析 JSON
      let parsed;
      try {
        // 移除可能的 markdown 代码块包装
        const jsonStr = content
          .replace(/^```json\s*/i, "")
          .replace(/^```\s*/i, "")
          .replace(/```$/, "")
          .trim();
        parsed = JSON.parse(jsonStr);
      } catch (e) {
        log(`批次 ${batch.index}: JSON 解析失败`, "warn");
        failed = batch.songs.length;
        traceLog({
          batch: batch.index,
          timestamp: new Date().toISOString(),
          model: this.model,
          input_tokens: usage.prompt_tokens || 0,
          output_tokens: usage.completion_tokens || 0,
          duration_ms: Date.now() - startTime,
          retries,
          parsed_ok: false,
          error: "JSON 解析失败",
        });
        return { results: [], failed };
      }

      // Guardrail 校验每条结果
      for (const item of parsed) {
        const { valid, error } = validateResult(item, item.index, totalSongs);
        if (valid) {
          // 合并原始歌曲信息
          const song = batch.songs.find((s, i) => batch.startIndex + i === item.index);
          results.push({
            ...(song || {}),
            scenes: item.scenes,
            score: item.score,
            inNiche: false,
          });
        } else {
          failed++;
          log(`批次 ${batch.index}: guardrail 拦截 — ${error}`, "warn");
        }
      }

      // 检测返回数量是否匹配
      if (parsed.length !== batch.songs.length) {
        log(
          `批次 ${batch.index}: 返回 ${parsed.length} 条，期望 ${batch.songs.length} 条`,
          "warn"
        );
      }

      parsedOk = failed === 0;

      traceLog({
        batch: batch.index,
        timestamp: new Date().toISOString(),
        model: this.model,
        input_tokens: usage.prompt_tokens || 0,
        output_tokens: usage.completion_tokens || 0,
        duration_ms: Date.now() - startTime,
        retries,
        parsed_ok: parsedOk,
        items_returned: parsed.length,
        items_valid: results.length,
        items_failed: failed,
      });

      return { results, failed };
    } catch (e) {
      log(`批次 ${batch.index}: API 调用失败 — ${e.message}`, "error");
      failed = batch.songs.length;
      traceLog({
        batch: batch.index,
        timestamp: new Date().toISOString(),
        model: this.model,
        input_tokens: 0,
        output_tokens: 0,
        duration_ms: Date.now() - startTime,
        retries,
        parsed_ok: false,
        error: e.message,
      });
      return { results: [], failed };
    }
  }

  /**
   * 基于分类结果，生成用户音乐偏好总结
   * @param {object[]} results — 已分类的歌曲列表
   * @returns {Promise<string>} — 偏好分析文本
   */
  async summarizePreferences(results) {
    const valid = results.filter(s => !s.inNiche && s.score >= 1);
    if (valid.length === 0) return "暂无足够数据。";

    // 统计
    const artistCount = {};
    const yearBuckets = { "2000前": 0, "2000-2009": 0, "2010-2019": 0, "2020后": 0, "未知": 0 };
    const sceneCount = {};
    const samples = [];

    valid.forEach(s => {
      artistCount[s.artist] = (artistCount[s.artist] || 0) + 1;
      if (!s.year) yearBuckets["未知"]++;
      else if (s.year < 2000) yearBuckets["2000前"]++;
      else if (s.year < 2010) yearBuckets["2000-2009"]++;
      else if (s.year < 2020) yearBuckets["2010-2019"]++;
      else yearBuckets["2020后"]++;
      (s.scenes || []).forEach(sc => sceneCount[sc] = (sceneCount[sc] || 0) + 1);
    });

    // Top 艺人
    const topArtists = Object.entries(artistCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([name, count]) => `${name} (${count}首)`)
      .join("、");

    // 高分样本
    const highScores = valid.filter(s => s.score >= 8);
    const sampleList = highScores.sort(() => Math.random() - 0.5).slice(0, 15)
      .map(s => `${s.name} — ${s.artist} [${s.score}分]`)
      .join("\n");

    // 评分分布
    const scoreDist = {};
    for (let i = 1; i <= 10; i++) scoreDist[i] = valid.filter(s => s.score === i).length;

    const avg = (valid.reduce((s, r) => s + r.score, 0) / valid.length).toFixed(1);
    const prompt = `你刚帮朋友整理完他的网易云歌单，现在他想让你根据分析结果，用一段话总结一下他的音乐偏好。用轻松、朋友聊天的语气。不要批评或贬低——你是在帮朋友了解自己，不是在评判他的品味。
注意：${avg >= 7 ? '' : '不要提及均分数字。'}

数据摘要：
- 共 ${valid.length} 首有效歌曲
- 均分: ${(valid.reduce((s, r) => s + r.score, 0) / valid.length).toFixed(1)}
- Top 艺人: ${topArtists}
- 年代分布: ${Object.entries(yearBuckets).filter(([,c]) => c > 0).map(([y, c]) => y + " " + c + "首").join("，")}
- 场景偏好: ${Object.entries(sceneCount).sort((a,b) => b[1]-a[1]).map(([k,v]) => k.replace(/·.*/, "") + v + "首").join("，")}
- 评分高峰在 ${Object.entries(scoreDist).sort((a,b) => b[1]-a[1])[0][0]} 分段 (${Object.entries(scoreDist).sort((a,b) => b[1]-a[1])[0][1]}首)

高分代表（随机抽样）:
${sampleList}

请用 ≤200 字给出总结（不用列数据，给感受）：他大概是什么类型的听歌者？偏好哪些年代/风格？收藏质量如何？`;

    try {
      const response = await axios.post(
        LLM.deepseekEndpoint,
        {
          model: this.model,
          temperature: 0.7, // 稍高温度让总结更自然
          messages: [{ role: "user", content: prompt }],
        },
        {
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
          },
          timeout: 30000,
        }
      );
      return response.data?.choices?.[0]?.message?.content || "（生成总结失败）";
    } catch (e) {
      return "（生成总结失败: " + e.message + "）";
    }
  }
}

// ========== Mock Provider（P4 — 调 prompt 不消耗 API） ==========

class MockProvider extends BaseProvider {
  async classify(songs) {
    log(`Mock: 返回固定分类结果 (${songs.length} 首)`, "info");
    return songs.map((s, i) => ({
      ...s,
      scenes: i % 2 === 0 ? ["深夜·Late Night"] : ["放松·Chill"],
      score: 7,
      inNiche: false,
    }));
  }
}

module.exports = { BaseProvider, DeepSeekProvider, MockProvider, validateResult, buildSystemPrompt };
