/**
 * 网易云 API 封装层（API v4，@neteasecloudmusicapienhanced/api）
 *
 * API v4 路由由模块文件名决定：playlist_create.js → POST /playlist/create
 * Cookie 通过 HTTP Header 传递，不是 URL 参数。
 */

const { spawn } = require("child_process");
const axios = require("axios");
const fs = require("fs");
const path = require("path");
const { NETEASE_API_BASE, NETEASE_API_PORT, NETEASE_API_APP, PATHS } = require("./config");
const { sleep, retry, log } = require("./utils");

class NeteaseAPI {
  constructor() {
    this.cookie = null;
    this.uid = null;
    this._proc = null;
  }

  // ========== 服务管理 ==========

  async startServer() {
    const appJs = path.resolve(NETEASE_API_APP);
    if (!fs.existsSync(appJs)) {
      throw new Error(`API 服务入口不存在: ${appJs}`);
    }
    this._proc = spawn("node", [appJs], {
      cwd: path.resolve("."),
      stdio: "ignore",
      env: { ...process.env, PORT: String(NETEASE_API_PORT) },
    });
    for (let i = 1; i <= 60; i++) {
      await sleep(1000);
      try {
        await axios.get(`${NETEASE_API_BASE}/login/qr/key`, { params: { t: Date.now() }, timeout: 5000 });
        log(`API 服务就绪 (${i}s)`);
        return;
      } catch (e) { process.stdout.write(`\r   等待 API 就绪 (${i}s)...`); }
    }
    this._proc.kill();
    throw new Error("API 服务启动超时 (60s)");
  }

  stop() {
    if (this._proc) { this._proc.kill(); this._proc = null; log("API 服务已关闭"); }
  }

  // ========== Cookie ==========

  _loadCookie() {
    try { return fs.readFileSync(PATHS.cookie, "utf-8").trim(); } catch (e) { return null; }
  }
  _saveCookie(ck) {
    try {
      const dir = path.dirname(PATHS.cookie);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(PATHS.cookie, ck, "utf-8");
    } catch (e) { /* */ }
  }

  // ========== HTTP helpers ==========

  /** 所有请求：cookie 通过 URL 参数传递（与 test-phase1.js 一致） */
  async _get(route, params = {}) {
    const res = await axios.get(`${NETEASE_API_BASE}${route}`, {
      params: { ...params, cookie: this.cookie || "", timestamp: Date.now() },
      timeout: 15000,
    });
    return res.data;
  }

  async _post(route, data = {}, params = {}) {
    const res = await axios.post(`${NETEASE_API_BASE}${route}`, data, {
      params: { ...params, cookie: this.cookie || "", timestamp: Date.now() },
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: 15000,
    });
    return res.data;
  }

  // ========== 登录 ==========

  async login() {
    const saved = this._loadCookie();
    if (saved) {
      this.cookie = saved;
      try {
        const acc = await this._get("/user/account");
        if (acc.profile?.userId) {
          this.uid = acc.profile.userId;
          log(`复用登录 — ${acc.profile.nickname} (uid: ${this.uid})`);
          return;
        }
      } catch (e) { /* 过期 */ }
      log("登录已过期，重新扫码", "warn");
      try { fs.unlinkSync(PATHS.cookie); } catch (e) { /* */ }
    }

    // 扫码流程
    const keyRes = await axios.get(`${NETEASE_API_BASE}/login/qr/key`, { params: { timestamp: Date.now() } });
    const unikey = keyRes.data?.data?.unikey || keyRes.data?.unikey;
    if (!unikey) throw new Error("获取二维码 key 失败");

    const qrRes = await axios.get(`${NETEASE_API_BASE}/login/qr/create`, {
      params: { key: unikey, qrimg: true, timestamp: Date.now() },
    });
    const qrimg = qrRes.data?.data?.qrimg || qrRes.data?.qrimg;
    if (qrimg) {
      const data = qrimg.replace(/^data:image\/\w+;base64,/, "");
      const file = path.resolve("qr-code.png");
      fs.writeFileSync(file, Buffer.from(data, "base64"));
      const { exec } = require("child_process");
      exec((process.platform === "win32" ? `start "" "` : `open "`) + file + `"`);
      console.log("   📱 打开 qr-code.png 扫码登录");
    }

    let lastCode = 0, t = 0;
    while (true) {
      await sleep(2500); t++;
      const res = await axios.get(`${NETEASE_API_BASE}/login/qr/check`, {
        params: { key: unikey, timestamp: Date.now() },
      });
      const { code, message, cookie } = res.data || {};
      if (code === 800) {
        if (t % 5 === 0) process.stdout.write(`\r   等待扫码 (${Math.floor(t * 2.5)}s)...`);
      } else if (code === 801) {
        if (lastCode !== 801) console.log("\n   ✅ 已扫码，手机上点击确认");
      } else if (code === 802 || (message && message.includes("成功"))) {
        console.log("\n   ✅ 登录成功");
        this.cookie = cookie || "";
        if (this.cookie) this._saveCookie(this.cookie);
        break;
      } else if (code === 803) {
        throw new Error("二维码已过期，请重新运行");
      }
      lastCode = code;
      if (t > 200) throw new Error("扫码超时");
    }

    const acc = await this._get("/user/account");
    this.uid = acc.profile?.userId;
    log(`登录成功 — ${acc.profile?.nickname} (uid: ${this.uid})`);
    try { fs.unlinkSync(path.resolve("qr-code.png")); } catch (e) { /* */ }
  }

  async start() {
    await this.startServer();
    await this.login();
  }

  // ========== 数据获取 ==========

  async getLikedSongIds() {
    if (!this.uid) throw new Error("请先登录");
    const res = await retry(
      () => this._get("/likelist", { uid: this.uid }),
      { label: "获取红心列表" }
    );
    const ids = res.ids || res.data?.ids || [];
    log(`红心歌曲: ${ids.length} 首`);
    return ids;
  }

  async getSongDetail(ids) {
    const BATCH = 500;
    const all = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      const chunk = ids.slice(i, i + BATCH);
      const res = await retry(
        () => this._get("/song/detail", { ids: chunk.join(",") }),
        { label: `歌曲详情 ${i + 1}-${Math.min(i + BATCH, ids.length)}` }
      );
      const songs = res.songs || res.data?.songs || [];
      all.push(...songs);
      if (i + BATCH < ids.length) await sleep(500);
    }
    log(`歌曲详情: ${all.length}/${ids.length} 首`);
    return all;
  }

  async getUserAccount() {
    return this._get("/user/account");
  }

  // ========== 歌单操作 ==========

  async getUserPlaylists() {
    const res = await retry(
      () => this._post("/user/playlist", { uid: this.uid, limit: 1000, offset: 0, includeVideo: true }),
      { label: "获取用户歌单" }
    );
    return res.playlist || res.data?.playlist || [];
  }

  async createPlaylist(name) {
    const res = await retry(
      () => this._post("/playlist/create", { name }),
      { label: `创建歌单: ${name}` }
    );
    const id = res.id || res.playlist?.id || res.data?.id;
    if (!id) throw new Error(`创建歌单 "${name}" 失败`);
    log(`歌单已创建: "${name}" (id: ${id})`);
    return id;
  }

  async deletePlaylist(id) {
    await retry(
      () => this._post("/playlist/delete", { id: String(id) }),
      { label: `删除歌单 ${id}` }
    );
    log(`歌单已删除: ${id}`);
  }

  async addTracks(playlistId, trackIds) {
    await retry(
      () => this._post("/playlist/track/add", {
        pid: String(playlistId),
        ids: trackIds.join(","),
      }),
      { label: `添加 ${trackIds.length} 首到歌单 ${playlistId}` }
    );
    log(`${trackIds.length} 首已添加到歌单 ${playlistId}`);
  }

  // ========== 取消红心 ==========

  async removeFromLiked(trackIds) {
    for (const id of trackIds) {
      await retry(
        () => this._post("/song/like", {
          id: String(id),
          like: "false",
          uid: String(this.uid),
        }),
        { label: `取消红心 ${id}` }
      );
      await sleep(300);
    }
    log(`已取消红心: ${trackIds.length} 首`);
  }

  /**
   * 获取指定歌单的歌曲列表
   * @param {number} playlistId — 歌单 ID
   * @returns {Promise<object[]>} — songs.json 格式
   */
  async fetchPlaylist(playlistId) {
    const res = await retry(
      () => this._post("/playlist/detail", { id: String(playlistId), s: 0 }),
      { label: `获取歌单 ${playlistId}` }
    );
    const tracks = res.playlist?.tracks || res.data?.playlist?.tracks || [];
    const songs = tracks.map(t => {
      const s = t;
      return {
        id: s.id,
        name: s.name || "",
        artist: (s.ar || []).map(a => a.name).join("/"),
        album: (s.al || {}).name || "",
        duration: Math.round((s.dt || 0) / 1000),
        year: s.publishTime ? new Date(s.publishTime).getFullYear() : null,
        pop: typeof s.pop === "number" ? s.pop : null,
        tags: {
          display: s.displayTags || null,
          entertainment: s.entertainmentTags || null,
          award: s.awardTags || null,
          mark: s.markTags || null,
          tagPic: s.tagPicList || null,
        },
      };
    });
    log(`歌单 ${playlistId}: ${songs.length} 首`);
    return songs;
  }

  // ========== 全量获取 ==========

  async fetchAllSongs() {
    const ids = await this.getLikedSongIds();
    if (ids.length === 0) throw new Error("红心列表为空");
    const rawSongs = await this.getSongDetail(ids);
    return rawSongs.map((s) => ({
      id: s.id,
      name: s.name || "",
      artist: (s.ar || []).map((a) => a.name).join("/"),
      album: (s.al || {}).name || "",
      duration: Math.round((s.dt || 0) / 1000),
      year: s.publishTime ? new Date(s.publishTime).getFullYear() : null,
      pop: typeof s.pop === "number" ? s.pop : null,
      tags: {
        display: s.displayTags || null,
        entertainment: s.entertainmentTags || null,
        award: s.awardTags || null,
        mark: s.markTags || null,
        tagPic: s.tagPicList || null,
      },
    }));
  }
}

module.exports = { NeteaseAPI };
