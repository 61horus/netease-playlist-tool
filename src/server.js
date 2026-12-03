/**
 * Express 本地服务器 — 托管前端页面 + API 路由
 *
 * 启动：node src/server.js
 * 自动打开浏览器访问 http://localhost:3000
 */

const axios = require("axios");
const express = require("express");
const fs = require("fs");
const path = require("path");
const { SERVER, PATHS, SCENE_KEYS, LLM, NETEASE_API_BASE } = require("./config");
const { NeteaseAPI } = require("./netease");
const { DeepSeekProvider } = require("./classifier");
const { log } = require("./utils");

const app = express();
app.use(express.json());

// 持久化 NeteaseAPI 实例
let api = null;
let apiPromise = null;

// ========== 进程管理 ==========
const PID_FILE = PATHS.songs.replace("songs.json", "server.pid");

// 启动前杀掉上次的进程
(function killOldProcess() {
  try {
    if (fs.existsSync(PID_FILE)) {
      const oldPid = parseInt(fs.readFileSync(PID_FILE, "utf-8").trim());
      try { process.kill(oldPid, "SIGTERM"); log(`已终止旧进程 PID=${oldPid}`, "info"); }
      catch (e) { /* 已不存在 */ }
      fs.unlinkSync(PID_FILE);
    }
  } catch (e) { /* */ }
  // 写入当前 PID
  try {
    const dir = require("path").dirname(PID_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(PID_FILE, String(process.pid), "utf-8");
  } catch (e) { /* */ }
})();

// 退出时清理
process.on("exit", () => { try { fs.unlinkSync(PID_FILE); } catch (e) {} }); // 防止并发时重复启动

/** 带 cookie 过期重试的 API 获取 */
async function ensureApiWithRetry() {
  const a = await ensureApi();
  // 先快速检查 cookie 是否有效
  if (a.cookie) {
    try {
      const ck = encodeURIComponent(a.cookie);
      await axios.get(`${NETEASE_API_BASE}/login/status?cookie=${ck}&timestamp=${Date.now()}`, { timeout: 5000 });
    } catch (e) {
      if (e.response?.status === 401 || e.response?.status === 301) {
        log("Cookie 已过期，尝试刷新...", "warn");
        const { ok } = await a.refreshLogin();
        if (!ok) throw new Error("Cookie 已过期，请重新扫码登录");
      }
    }
  }
  return a;
}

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

// ========== Cookie 刷新 ==========

app.post("/api/refresh-login", async (req, res) => {
  try {
    if (!api) await ensureApiService();
    if (!api.cookie && fs.existsSync(PATHS.cookie)) {
      api.cookie = fs.readFileSync(PATHS.cookie, "utf-8").trim();
    }
    const { ok } = await api.refreshLogin();
    if (ok) {
      // 更新文件
      fs.writeFileSync(PATHS.cookie, api.cookie, "utf-8");
      return res.json({ ok: true });
    }
    res.json({ ok: false, msg: "Cookie 刷新失败，请重新扫码登录" });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ========== 登录相关 ==========

// 确保 API 服务运行（不登录，仅启动服务）
async function ensureApiService() {
  if (api && api.cookie) return api;
  if (apiPromise) return apiPromise;
  apiPromise = (async () => {
    const a = new NeteaseAPI();
    await a.startServer(); // 只启动服务，不登录
    api = a;
    apiPromise = null;
    return a;
  })();
  return apiPromise;
}

app.get("/api/qr-key", async (req, res) => {
  try {
    await ensureApiService();
    const keyRes = await axios.get(`${NETEASE_API_BASE}/login/qr/key`, {
      params: { timestamp: Date.now() },
    });
    res.json(keyRes.data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/qr-create", async (req, res) => {
  try {
    const { key } = req.query;
    if (!key) return res.status(400).json({ error: "缺少 key" });
    const qrRes = await axios.get(`${NETEASE_API_BASE}/login/qr/create`, {
      params: { key, qrimg: true, timestamp: Date.now() },
    });
    res.json(qrRes.data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/qr-check", async (req, res) => {
  try {
    const { key } = req.query;
    if (!key) return res.status(400).json({ error: "缺少 key" });
    const checkRes = await axios.get(`${NETEASE_API_BASE}/login/qr/check`, {
      params: { key, timestamp: Date.now() },
    });
    const data = checkRes.data || {};
    // 803=登录成功，保存 cookie
    if (data.code === 803 && data.cookie && data.cookie.includes('MUSIC_U')) {
      api.cookie = data.cookie;
      api.uid = null;
      try {
        const ck2 = data.cookie;
        const acc = await axios.get(
          `${NETEASE_API_BASE}/user/account?timestamp=${Date.now()}&cookie=${encodeURIComponent(ck2)}`
        );
        api.uid = acc.data?.profile?.userId || null;
        api.nickname = acc.data?.profile?.nickname || "";
      } catch (e) { /* ignore */ }
      // 保存到文件
      try {
        fs.writeFileSync(PATHS.cookie, data.cookie, "utf-8");
      } catch (e) { /* ignore */ }
      log("扫码登录成功", "info");
    }
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/user-info", async (req, res) => {
  try {
    if (!api || !api.cookie) {
      await ensureApiService();
      if (fs.existsSync(PATHS.cookie)) {
        api.cookie = fs.readFileSync(PATHS.cookie, "utf-8").trim();
        try {
          const cookie = api.cookie;
          const acc = await axios.get(
            `${NETEASE_API_BASE}/user/account?timestamp=${Date.now()}&cookie=${encodeURIComponent(cookie)}`
          );
          api.uid = acc.data?.profile?.userId || null;
          api.nickname = acc.data?.profile?.nickname || "";
        } catch (e) { api.cookie = null; }
      }
    }
    // 检查本地数据是否属于当前用户
    let dataMatch = true;
    try {
      const uidFile = PATHS.songs.replace(".json", ".uid");
      if (fs.existsSync(uidFile) && api.uid) {
        const savedUid = fs.readFileSync(uidFile, "utf-8").trim();
        dataMatch = savedUid === String(api.uid);
      } else if (fs.existsSync(PATHS.songs) && !fs.existsSync(uidFile)) {
        dataMatch = false; // 有数据但没 uid 文件，旧版本数据
      }
      // 数据不匹配 → 清空旧数据
      if (!dataMatch) {
        try { if (fs.existsSync(PATHS.songs)) fs.unlinkSync(PATHS.songs); } catch (e) {}
        try { if (fs.existsSync(PATHS.results)) fs.unlinkSync(PATHS.results); } catch (e) {}
        try { if (fs.existsSync(uidFile)) fs.unlinkSync(uidFile); } catch (e) {}
      }
    } catch (e) { /* ignore */ }

    res.json({
      loggedIn: !!(api && api.cookie && api.uid),
      uid: api?.uid || null,
      nickname: api?.nickname || "",
      dataMatch,
    });
  } catch (e) { res.json({ loggedIn: false }); }
});

app.post("/api/logout", async (req, res) => {
  try {
    if (fs.existsSync(PATHS.cookie)) fs.unlinkSync(PATHS.cookie);
    if (api) {
      api.cookie = null; api.uid = null; api.nickname = "";
      // 清除 Netease API 的登录状态
      try {
        await axios.get(`${NETEASE_API_BASE}/logout?timestamp=${Date.now()}`);
      } catch (e) { /* ignore */ }
    }
    log("已退出登录", "info");
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ========== 数据同步 ==========

app.post("/api/refetch", async (req, res) => {
  try {
    const a = await ensureApi();
    if (!a.uid) return res.status(401).json({ error: "请先登录" });
    // 清空旧结果（新用户需要重新分类）
    if (fs.existsSync(PATHS.results)) fs.unlinkSync(PATHS.results);
    const songs = await a.fetchAllSongs();
    fs.writeFileSync(PATHS.songs, JSON.stringify(songs, null, 2), "utf-8");
    // 记录 uid
    if (a.uid) fs.writeFileSync(PATHS.songs.replace(".json", ".uid"), String(a.uid), "utf-8");
    log(`数据同步: ${songs.length} 首`, "info");
    res.json({ ok: true, count: songs.length });
  } catch (e) {
    log(`数据同步失败: ${e.message}`, "error");
    res.status(500).json({ error: e.message });
  }
});

// ========== 歌曲试听 ==========

app.get("/api/song-url", async (req, res) => {
  try {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: "缺少歌曲 id" });
    const a = await ensureApi();
    const body = `id=${id}&br=320000&cookie=${encodeURIComponent(a.cookie || "")}&timestamp=${Date.now()}`;
    const urlRes = await axios.post(
      `${NETEASE_API_BASE}/song/url`,
      body,
      { headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: 10000 }
    );
    const arr = urlRes.data?.data || urlRes.data?.body?.data || [];
    const data = arr.find(d => d.id == id) || arr[0];
    if (data?.url) {
      res.json({ ok: true, url: data.url, br: data.br, type: data.type });
    } else {
      // 降低码率重试
      const body2 = `id=${id}&br=128000&cookie=${encodeURIComponent(a.cookie || "")}&timestamp=${Date.now()}`;
      const retryRes = await axios.post(
        `${NETEASE_API_BASE}/song/url`,
        body2,
        { headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: 10000 }
      );
      const arr2 = retryRes.data?.data || retryRes.data?.body?.data || [];
      const data2 = arr2.find(d => d.id == id) || arr2[0];
      if (data2?.url) {
        res.json({ ok: true, url: data2.url, br: data2.br, type: data2.type });
      } else {
        res.json({ ok: false, msg: "无播放链接（版权限制）" });
      }
    }
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ========== API: 偏好总结 ==========

app.get("/api/summary", (req, res) => {
  try {
    const summaryFile = PATHS.results.replace(".json", ".summary.txt");
    if (fs.existsSync(summaryFile)) {
      res.json({ ok: true, text: fs.readFileSync(summaryFile, "utf-8").trim() });
    } else {
      res.json({ ok: false, text: "" });
    }
  } catch (e) { res.json({ ok: false, text: "" }); }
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
  const createdIds = [];
  const errors = [];
  let a = null; // 声明在外层供 catch 回滚使用
  try {
    a = await ensureApiWithRetry();
    if (fs.existsSync(PATHS.cookie)) {
      a.cookie = fs.readFileSync(PATHS.cookie, "utf-8").trim();
    }

    const results = JSON.parse(fs.readFileSync(PATHS.results, "utf-8"));
    const minScore = parseInt(req.body.minScore) || 1;

    // 1. 获取现有歌单（用于后续清理同名旧歌单）
    const existing = await a.getUserPlaylists();

    // 2. 创建场景歌单（间隔 2s 防止限频）。先建新的，成功后再删旧的
    for (const scene of SCENE_KEYS) {
      const tracks = results.filter(
        (s) => !s.inNiche && (s.scenes || []).includes(scene) && s.score >= minScore
      );
      if (tracks.length === 0) continue;

      try {
        await require("./utils").sleep(2000);
        // 先创建新歌单 + 添加歌曲，成功后再删旧的
        const pid = await a.createPlaylist(scene);
        createdIds.push(pid);
        await a.addTracks(pid, tracks.map((s) => s.id));
        created.push({ name: scene, count: tracks.length });
        // 新歌单就绪后才清理旧版
        const old = existing.find((pl) => pl.name === scene);
        if (old) await a.deletePlaylist(old.id);
      } catch (e) {
        errors.push({ name: scene, error: e.message });
      }
    }

    // 3. 创建小众歌单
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

    // 4. 创建用户自定义歌单
    for (const custom of req.body.custom || []) {
      const { name, songIds } = custom;
      if (!name || !songIds || songIds.length === 0) continue;
      try {
        await require("./utils").sleep(2000);
        const pid = await a.createPlaylist(name);
        createdIds.push(pid);
        await a.addTracks(pid, songIds);
        created.push({ name, count: songIds.length });
        // 成功后清理同名旧歌单
        const old = existing.find((pl) => pl.name === name);
        if (old) await a.deletePlaylist(old.id);
      } catch (e) {
        errors.push({ name, error: e.message });
      }
    }

    // 回滚：有错误时删除已创建的歌单
    if (errors.length > 0 && createdIds.length > 0) {
      log(`回滚: 删除 ${createdIds.length} 个已创建歌单`, "warn");
      for (const pid of createdIds) {
        try { await a.deletePlaylist(pid); await new Promise(r => setTimeout(r, 500)); }
        catch (e) { /* 回滚失败继续 */ }
      }
      return res.json({ ok: false, created: [], errors, rolledBack: createdIds.length, msg: "部分失败，已回滚" });
    }

    res.json({ ok: true, created, errors });
  } catch (e) {
    // 顶层异常也回滚
    if (createdIds.length > 0) {
      for (const pid of createdIds) {
        try { await a.deletePlaylist(pid); } catch (e2) {}
      }
    }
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
    const a = await ensureApiWithRetry();
    await a.removeFromLiked(songIds);

    // 同步更新本地数据：从 results.json 移除已删除歌曲
    try {
      if (fs.existsSync(PATHS.results)) {
        const results = JSON.parse(fs.readFileSync(PATHS.results, "utf-8"));
        const filtered = results.filter(s => !songIds.includes(s.id));
        if (filtered.length !== results.length) {
          fs.writeFileSync(PATHS.results, JSON.stringify(filtered, null, 2), "utf-8");
          log(`results.json 已同步: ${filtered.length} 首 (移除 ${results.length - filtered.length} 首)`);
        }
      }
      // 同样从 songs.json 移除
      if (fs.existsSync(PATHS.songs)) {
        const songs = JSON.parse(fs.readFileSync(PATHS.songs, "utf-8"));
        const filteredSongs = songs.filter(s => !songIds.includes(s.id));
        if (filteredSongs.length !== songs.length) {
          fs.writeFileSync(PATHS.songs, JSON.stringify(filteredSongs, null, 2), "utf-8");
        }
      }
    } catch (e) { log(`同步本地数据失败: ${e.message}`, "warn"); }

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
  // 预热：提前启动网易云 API 服务，避免首次写操作 502
  log("正在预热网易云 API 服务...", "info");
  ensureApiService().then(() => log("网易云 API 服务已就绪", "info")).catch(e => log("API 预热失败: " + e.message, "error"));

  let port = SERVER.port;
  for (let i = 0; i < (SERVER.portMaxRetry || 10); i++) {
    try {
      await new Promise((resolve, reject) => {
        const srv = app.listen(port, () => {
          srv.removeListener('error', reject);
          resolve();
        });
        srv.on('error', reject);
      });
      log(`Web 服务已启动: http://localhost:${port}`, "info");
      if (SERVER.autoOpen) {
        const { exec } = require("child_process");
        const url = `http://localhost:${port}`;
        const cmd = process.platform === "win32" ? `start "" "${url}"` : `open "${url}"`;
        exec(cmd);
      }
      return;
    } catch (e) {
      if (e.code === 'EADDRINUSE') {
        port++;
      } else {
        throw e;
      }
    }
  }
  throw new Error(`无法启动: 端口 ${SERVER.port}-${port - 1} 均被占用`);
}

// 直接运行时启动
if (require.main === module) {
  start();
}

module.exports = { app, start };
