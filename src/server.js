/**
 * Express 本地服务器 — 托管前端页面 + API 路由
 *
 * 启动：node src/server.js
 * 自动打开浏览器访问 http://localhost:3000
 */

const express = require("express");
const fs = require("fs");
const path = require("path");
const { SERVER, PATHS, SCENE_KEYS, LLM } = require("./config");
const { NeteaseAPI } = require("./netease");
const { DeepSeekProvider } = require("./classifier");
const { log } = require("./utils");

const app = express();
app.use(express.json());

// 持久化 NeteaseAPI 实例，首次写操作时懒加载，后续复用
let api = null;
let apiPromise = null; // 防止并发时重复启动

async function ensureApi() {
  if (api && api.cookie) return api;
  if (apiPromise) return apiPromise;
  apiPromise = (async () => {
    const a = new NeteaseAPI();
    await a.start();
    api = a;
    apiPromise = null;
    return a;
  })();
  return apiPromise;
}

// ========== 静态文件 ==========

app.get("/", (req, res) => {
  res.sendFile(path.resolve("public/index.html"));
});

// ========== API: 获取分类结果 ==========

app.get("/api/results", (req, res) => {
  try {
    if (!fs.existsSync(PATHS.results)) {
      return res.json([]);
    }
    const data = JSON.parse(fs.readFileSync(PATHS.results, "utf-8"));
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ========== API: 保存单首修改 ==========

app.post("/api/save", (req, res) => {
  try {
    const { songId, changes } = req.body;
    if (!songId || !changes) {
      return res.status(400).json({ error: "缺少 songId 或 changes" });
    }

    const results = JSON.parse(fs.readFileSync(PATHS.results, "utf-8"));
    const idx = results.findIndex((s) => s.id === songId);
    if (idx === -1) {
      return res.status(404).json({ error: "歌曲不存在" });
    }

    // 合并修改
    Object.assign(results[idx], changes);

    // 如果从小众歌单中救回，确保 inNiche 被正确更新
    if (changes.inNiche === false && changes.scenes && changes.scenes.length > 0) {
      results[idx].inNiche = false;
    }

    fs.writeFileSync(PATHS.results, JSON.stringify(results, null, 2), "utf-8");
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ========== API: 创建歌单 ==========

app.post("/api/create-playlists", async (req, res) => {
  const created = [];
  const errors = [];
  try {
    const a = await ensureApi();

    const results = JSON.parse(fs.readFileSync(PATHS.results, "utf-8"));

    // 1. 获取现有歌单，删除旧的分类歌单
    const existing = await a.getUserPlaylists();
    const toDelete = existing.filter((pl) =>
      SCENE_KEYS.includes(pl.name) || pl.name === PATHS.nichePlaylist || pl.name === "小众·Hidden Gems"
    );

    // 2. 删除用户自定义歌单（带"歌单"前缀且在本次创建列表中的）
    const customNames = (req.body.custom || []).map((c) => c.name);
    for (const pl of existing) {
      if (customNames.includes(pl.name)) {
        try {
          await a.deletePlaylist(pl.id);
        } catch (e) { /* 不存在就算了 */ }
      }
    }

    // 3. 创建场景歌单（间隔 2s 防止限频）
    for (const scene of SCENE_KEYS) {
      const tracks = results.filter(
        (s) => !s.inNiche && (s.scenes || []).includes(scene)
      );
      if (tracks.length === 0) continue;

      try {
        const old = existing.find((pl) => pl.name === scene);
        if (old) await a.deletePlaylist(old.id);

        await require("./utils").sleep(2000); // 限频间隔
        const pid = await a.createPlaylist(scene);
        await a.addTracks(pid, tracks.map((s) => s.id));
        created.push({ name: scene, count: tracks.length });
      } catch (e) {
        errors.push({ name: scene, error: e.message });
      }
    }

    // 4. 创建小众歌单
    const niche = results.filter((s) => s.inNiche);
    if (niche.length > 0) {
      try {
        const oldNiche = existing.find((pl) => pl.name === "小众·Hidden Gems");
        if (oldNiche) await a.deletePlaylist(oldNiche.id);

        const pid = await a.createPlaylist("小众·Hidden Gems");
        await a.addTracks(pid, niche.map((s) => s.id));
        created.push({ name: "小众·Hidden Gems", count: niche.length });
      } catch (e) {
        errors.push({ name: "小众·Hidden Gems", error: e.message });
      }
    }

    // 5. 创建用户自定义歌单
    for (const custom of req.body.custom || []) {
      const { name, songIds } = custom;
      if (!name || !songIds || songIds.length === 0) continue;
      try {
        const pid = await a.createPlaylist(name);
        await a.addTracks(pid, songIds);
        created.push({ name, count: songIds.length });
      } catch (e) {
        errors.push({ name, error: e.message });
      }
    }

    res.json({ ok: true, created, errors });
  } catch (e) {
    log(`创建歌单失败: ${e.message}`, "error");
    res.status(500).json({ error: e.message });
  }
});

// ========== API: 删除歌曲（取消红心） ==========

app.post("/api/delete-songs", async (req, res) => {
  const { songIds } = req.body;
  if (!songIds || !Array.isArray(songIds) || songIds.length === 0) {
    return res.status(400).json({ error: "缺少 songIds" });
  }
  try {
    const a = await ensureApi();
    await a.removeFromLiked(songIds);
    res.json({ ok: true, count: songIds.length });
  } catch (e) {
    log(`删除歌曲失败: ${e.message}`, "error");
    res.status(500).json({ error: e.message });
  }
});

// ========== API: 统计数据 ==========

app.get("/api/stats", (req, res) => {
  try {
    if (!fs.existsSync(PATHS.results)) {
      return res.json({});
    }
    const results = JSON.parse(fs.readFileSync(PATHS.results, "utf-8"));
    const valid = results.filter((s) => !s.inNiche);
    const niche = results.filter((s) => s.inNiche);

    const sceneCounts = {};
    SCENE_KEYS.forEach((k) => {
      sceneCounts[k] = valid.filter((s) => (s.scenes || []).includes(k)).length;
    });

    const scoreDist = {};
    for (let i = 1; i <= 10; i++) scoreDist[i] = 0;
    valid.forEach((s) => {
      if (s.score >= 1 && s.score <= 10) scoreDist[s.score]++;
    });

    res.json({
      total: results.length,
      valid: valid.length,
      niche: niche.length,
      sceneCounts,
      scoreDist,
      avgScore: valid.length > 0
        ? (valid.reduce((sum, s) => sum + s.score, 0) / valid.length).toFixed(1)
        : null,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ========== API: 配置 ==========
// 注意：API Key 仅保存在前端内存中，此处仅做中转

let runtimeConfig = {
  deepseekApiKey: null,
  threshold: LLM.cleanupThreshold,
  batchSize: LLM.batchSize,
  provider: LLM.provider,
};

app.get("/api/config", (req, res) => {
  // 不返回 API Key
  const { deepseekApiKey, ...safe } = runtimeConfig;
  res.json(safe);
});

app.post("/api/config", (req, res) => {
  const allowed = ["threshold", "batchSize", "provider"];
  for (const key of allowed) {
    if (req.body[key] !== undefined) runtimeConfig[key] = req.body[key];
  }
  if (req.body.deepseekApiKey !== undefined) {
    runtimeConfig.deepseekApiKey = req.body.deepseekApiKey;
  }
  res.json({ ok: true });
});

// ========== API: 重新分类 ==========

app.post("/api/reclassify", async (req, res) => {
  try {
    const apiKey = req.body.deepseekApiKey || runtimeConfig.deepseekApiKey;
    if (!apiKey) {
      return res.status(400).json({ error: "请提供 DeepSeek API Key" });
    }

    // 备份旧结果
    if (fs.existsSync(PATHS.results)) {
      const backup = PATHS.results.replace(".json", ".backup.json");
      fs.copyFileSync(PATHS.results, backup);
      log(`旧结果已备份: ${backup}`, "info");
    }

    // 加载歌曲
    const songs = JSON.parse(fs.readFileSync(PATHS.songs, "utf-8"));
    const valid = songs.filter((s) => s.name && s.artist);
    const niche = songs.filter((s) => !s.name || !s.artist);

    // 重新分类
    const classifier = new DeepSeekProvider(apiKey);
    const results = await classifier.classify(valid);
    const nicheResults = niche.map((s) => ({
      ...s,
      scenes: [],
      score: -1,
      inNiche: true,
    }));
    const all = [...results, ...nicheResults];

    fs.writeFileSync(PATHS.results, JSON.stringify(all, null, 2), "utf-8");
    log(`重新分类完成: ${all.length} 首`, "info");
    res.json({ ok: true, total: all.length });
  } catch (e) {
    log(`重新分类失败: ${e.message}`, "error");
    res.status(500).json({ error: e.message });
  }
});

// ========== 启动 ==========

async function start() {
  app.listen(SERVER.port, () => {
    log(`Web 服务已启动: http://localhost:${SERVER.port}`, "info");
    if (SERVER.autoOpen) {
      const { exec } = require("child_process");
      const url = `http://localhost:${SERVER.port}`;
      const cmd = process.platform === "win32" ? `start "" "${url}"` : `open "${url}"`;
      exec(cmd);
    }
  });
}

// 直接运行时启动
if (require.main === module) {
  start();
}

module.exports = { app, start };
