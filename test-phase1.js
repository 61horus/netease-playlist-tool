/**
 * 阶段 1 验证 — 全量 API 可行性
 *
 * 一次跑完：登录 → 红心列表 → 歌曲详情 → 创建歌单 → 添加歌曲 → 用户歌单列表 → 删除歌单
 * Cookie 持久化，免重复登录
 */
const { spawn } = require("child_process");
const axios = require("axios");
const fs = require("fs");
const path = require("path");

const API = "http://localhost:3000";
const COOKIE_FILE = path.join(__dirname, "data", "cookie.txt");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ========== 启动 API 服务 ==========

function startServer() {
  const appJs = path.join(__dirname, "node_modules/@neteasecloudmusicapienhanced/api/app.js");
  const proc = spawn("node", [appJs], { cwd: __dirname, stdio: "ignore", env: process.env });
  return new Promise(async (resolve) => {
    for (let i = 1; i <= 60; i++) {
      await sleep(1000);
      try {
        await axios.get(API + "/login/qr/key", { params: { t: Date.now() }, timeout: 5000 });
        console.log(`   API 就绪 (${i}s)\n`);
        return resolve(proc);
      } catch (e) { process.stdout.write(`\r   等待 (${i}s)...`); }
    }
    proc.kill(); throw new Error("API 启动超时");
  });
}

// ========== Cookie 持久化 ==========

function loadCookie() {
  try { return fs.readFileSync(COOKIE_FILE, "utf-8").trim(); } catch (e) { return null; }
}

function saveCookie(ck) {
  try {
    if (!fs.existsSync(path.dirname(COOKIE_FILE))) fs.mkdirSync(path.dirname(COOKIE_FILE), { recursive: true });
    fs.writeFileSync(COOKIE_FILE, ck, "utf-8");
  } catch (e) { /* ignore */ }
}

// ========== 登录 ==========

async function login() {
  const saved = loadCookie();
  if (saved) {
    const acc = await axios.get(API + "/user/account", { params: { cookie: saved, timestamp: Date.now() } });
    if (acc.data?.profile?.userId) {
      console.log(`   ✅ 复用登录，uid: ${acc.data.profile.userId}\n`);
      return saved;
    }
    console.log("   ⚠️ 登录已过期，重新扫码\n");
    try { fs.unlinkSync(COOKIE_FILE); } catch (e) { /* */ }
  }

  // 1. key
  const keyRes = await axios.get(API + "/login/qr/key", { params: { timestamp: Date.now() } });
  const unikey = keyRes.data?.data?.unikey || keyRes.data?.unikey;
  console.log(`   二维码 key: ${unikey}`);

  // 2. 生成二维码
  const qrRes = await axios.get(API + "/login/qr/create", {
    params: { key: unikey, qrimg: true, timestamp: Date.now() },
  });
  const qrimg = qrRes.data?.data?.qrimg || qrRes.data?.qrimg;
  if (qrimg) {
    const data = qrimg.replace(/^data:image\/\w+;base64,/, "");
    const f = path.join(__dirname, "qr-code.png");
    fs.writeFileSync(f, Buffer.from(data, "base64"));
    require("child_process").exec((process.platform === "win32" ? `start "" "` : `open "`) + f + `"`);
    console.log("   📱 打开 qr-code.png 扫码");
  }

  // 3. 轮询
  let lastCode = 0, t = 0;
  while (true) {
    await sleep(2500);
    t++;
    const res = await axios.get(API + "/login/qr/check", {
      params: { key: unikey, timestamp: Date.now() },
    });
    const { code, message, cookie } = res.data || {};

    if (code === 800) {
      if (t % 5 === 0) process.stdout.write(`\r   等待扫码 (${Math.floor(t * 2.5)}s)...`);
    } else if (code === 801) {
      if (lastCode !== 801) console.log("\n   ✅ 已扫码，手机上点击确认");
    } else if (code === 802 || (message && message.includes("成功"))) {
      console.log("\n   ✅ 登录成功\n");
      if (cookie) saveCookie(cookie);
      return cookie;
    } else if (code === 803) {
      console.log("\n   ❌ 二维码已过期，请重新运行");
      process.exit(1);
    }
    lastCode = code;
    if (t > 200) { console.log("\n   超时"); process.exit(1); }
  }
}

// ========== 辅助 ==========

function ok(text) { console.log(`   ✅ ${text}`); }
function warn(text) { console.log(`   ⚠️ ${text}`); }
function fail(text) { console.log(`   ❌ ${text}`); }

// ========== 主流程 ==========

(async () => {
  let proc, testPlaylistId, testPlaylistName;
  const results = {};

  try {
    console.log("🎵 阶段 1：全量 API 验证\n");

    // 启动
    console.log("[1] 启动 API 服务...");
    proc = await startServer();

    // 登录
    console.log("[2] 登录...");
    const cookie = await login();
    const p = { cookie, timestamp: Date.now() };

    // 用户信息
    console.log("[3] 获取用户信息...");
    const acc = await axios.get(API + "/user/account", { params: p });
    const uid = acc.data?.profile?.userId;
    ok(`用户: ${acc.data?.profile?.nickname || "(无昵称)"}  uid: ${uid}`);
    results.uid = uid;

    // 红心列表
    console.log("[4] 获取红心列表...");
    const like = await axios.get(API + "/likelist", { params: { uid, cookie, timestamp: Date.now() } });
    const ids = like.data?.ids || [];
    if (ids.length === 0) { fail("红心列表为空"); process.exit(1); }
    ok(`${ids.length} 首红心歌曲`);
    results.totalLiked = ids.length;

    // 歌曲详情（前 5 首 + 完整字段检查）
    console.log("[5] 获取歌曲详情...");
    const first5 = ids.slice(0, 5);
    const detail = await axios.get(API + "/song/detail", {
      params: { ids: first5.join(","), cookie, timestamp: Date.now() },
    });
    const songs = detail.data?.songs || [];
    if (songs.length > 0) {
      ok(`${songs.length} 首详情获取成功`);
      const s = songs[0];
      console.log(`   示例: ${s.name} - ${(s.ar || []).map(a => a.name).join("/")}`);
      // 记录关键字段是否存在
      const fields = Object.keys(s).sort().join(", ");
      console.log(`   字段: ${fields}`);

      // 标签相关字段检查
      const tagFields = Object.keys(s).filter(k =>
        ["tag", "genre", "style", "category", "label"].some(t => k.toLowerCase().includes(t))
      );
      results.hasTags = tagFields.length > 0;
      console.log(`   标签字段: ${tagFields.length > 0 ? tagFields.join(", ") : "❌ 未发现"}`);
    }

    // 创建测试歌单
    console.log("[6] 创建歌单...");
    testPlaylistName = "【测试】分类工具_" + Date.now();
    const createRes = await axios.get(API + "/playlist/create", {
      params: { name: testPlaylistName, cookie, timestamp: Date.now() },
    });
    testPlaylistId = createRes.data?.id || createRes.data?.data?.id || createRes.data?.playlist?.id;
    if (testPlaylistId) {
      ok(`"${testPlaylistName}" (id: ${testPlaylistId})`);
      results.createPlaylist = true;
    } else {
      warn(`创建返回异常: ${JSON.stringify(createRes.data).substring(0, 200)}`);
    }

    // 添加歌曲
    console.log("[7] 添加歌曲到歌单...");
    if (testPlaylistId) {
      await sleep(1000);
      const tracks = first5.join(",");
      const addRes = await axios.get(API + "/playlist/tracks", {
        params: { op: "add", pid: testPlaylistId, tracks, cookie, timestamp: Date.now() },
      });
      const addCode = addRes.data?.code || addRes.data?.body?.code;
      if (addCode === 200) {
        ok(`${first5.length} 首已添加`);
        results.addTracks = true;
      } else {
        warn(`状态码: ${addCode}, 响应: ${JSON.stringify(addRes.data).substring(0, 200)}`);
      }
    }

    // 用户歌单列表
    console.log("[8] 获取用户歌单列表...");
    const plRes = await axios.get(API + "/user/playlist", {
      params: { uid, cookie, timestamp: Date.now() },
    });
    const plist = plRes.data?.playlist || plRes.data?.data?.playlist || [];
    const found = plist.find(pl => pl.name === testPlaylistName);
    if (found) ok(`找到测试歌单 (${found.trackCount} 首)，共 ${plist.length} 个歌单`);
    else warn(`未找到测试歌单（用户共 ${plist.length} 个歌单）`);
    results.getPlaylists = true;

    // 删除歌单
    console.log("[9] 删除测试歌单...");
    if (testPlaylistId) {
      await sleep(1000);
      const delRes = await axios.get(API + "/playlist/delete", {
        params: { id: testPlaylistId, cookie, timestamp: Date.now() },
      });
      const delCode = delRes.data?.code;
      if (delCode === 200) { ok("已删除"); results.deletePlaylist = true; }
      else warn(`状态码: ${delCode}`);
    }

    // 清理二维码
    try { fs.unlinkSync(path.join(__dirname, "qr-code.png")); } catch (e) { /* */ }

    // 总结
    console.log("\n═══════ 阶段 1 验收 ═══════");
    console.log(`  登录              ✅`);
    console.log(`  红心列表 (${results.totalLiked}首)  ✅`);
    console.log(`  歌曲详情            ✅  (标签字段: ${results.hasTags ? "有" : "无"})`);
    console.log(`  创建歌单            ${results.createPlaylist ? "✅" : "⚠️"}`);
    console.log(`  添加歌曲            ${results.addTracks ? "✅" : "⚠️"}`);
    console.log(`  用户歌单列表        ✅`);
    console.log(`  删除歌单            ${results.deletePlaylist ? "✅" : "⚠️"}`);
    console.log("════════════════════════");

    const allOk = results.createPlaylist && results.addTracks && results.deletePlaylist;
    console.log(allOk ? "\n🎉 全部通过，阶段 1 完成！" : "\n⚠️ 有未通过的项，需排查");

  } catch (e) {
    console.error("\n❌", e.message);
    if (e.response) {
      console.error("HTTP", e.response.status, JSON.stringify(e.response.data).substring(0, 500));
    }
  } finally {
    // 清理残留
    if (testPlaylistId && proc) {
      try {
        const cookie = loadCookie();
        await axios.get(API + "/playlist/delete", {
          params: { id: testPlaylistId, cookie, timestamp: Date.now() },
        });
      } catch (e) { /* */ }
    }
    if (proc) proc.kill();
  }
})();
