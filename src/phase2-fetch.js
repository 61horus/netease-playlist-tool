/**
 * 阶段 2 入口 — 全量获取歌曲元数据，产出 data/songs.json
 *
 * 用法：node src/phase2-fetch.js
 */

const fs = require("fs");
const path = require("path");
const { NeteaseAPI } = require("./netease");
const { PATHS } = require("./config");
const { log } = require("./utils");

(async () => {
  const api = new NeteaseAPI();

  try {
    log("阶段 2：全量获取歌曲元数据", "info");

    // 1. 启动 + 登录
    await api.start();

    // 2. 获取全量歌曲
    const songs = await api.fetchAllSongs();

    // 3. 统计
    const withName = songs.filter((s) => s.name).length;
    const withArtist = songs.filter((s) => s.artist).length;
    const missingMeta = songs.filter((s) => !s.name || !s.artist).length;
    log(`共 ${songs.length} 首 | 有歌名 ${withName} | 有艺人 ${withArtist} | 元数据缺失 ${missingMeta}`);

    // 4. 写盘
    const dir = path.dirname(PATHS.songs);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(PATHS.songs, JSON.stringify(songs, null, 2), "utf-8");
    log(`${PATHS.songs} 已写入 (${(JSON.stringify(songs).length / 1024).toFixed(0)} KB)`, "info");

    // 5. 打印前 3 首示例
    console.log("\n前 3 首示例:");
    songs.slice(0, 3).forEach((s, i) => {
      console.log(`  [${i + 1}] ${s.name} — ${s.artist} (${s.year || "?"}) ${s.duration}s`);
    });

    log("阶段 2 完成 🎉", "info");
  } catch (e) {
    log(e.message, "error");
    console.error(e);
  } finally {
    api.stop();
  }
})();
