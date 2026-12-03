/**
 * 配置常量 — 歌单定义、API 端点、阈值、标签定义
 *
 * 所有可配置参数集中管理。运行时不修改此文件，通过 Web 界面 /api/config 调整。
 */

// ========== 网易云 API ==========

const NETEASE_API_BASE = "http://localhost:4001";
const NETEASE_API_PORT = 4001;
const NETEASE_API_APP = "node_modules/@neteasecloudmusicapienhanced/api/app.js";

// ========== 限频与容错 ==========

const RATE_LIMIT = {
  /** 请求间隔（毫秒） */
  interval: 500,
  /** 重试次数 */
  retries: 3,
  /** 指数退避基数（毫秒）：1s → 3s → 9s */
  retryBase: 1000,
  /** 单次请求超时（毫秒） */
  timeout: 15000,
  /** 触发风控后暂停（毫秒） */
  windControlPause: 5 * 60 * 1000,
  /** 可重试的 HTTP 状态码 */
  retryOn: [429, 502, 503],
};

// ========== LLM 分类 ==========

const LLM = {
  /** 默认 provider */
  provider: "deepseek",
  /** API 端点 */
  deepseekEndpoint: "https://api.deepseek.com/v1/chat/completions",
  /** 模型名 */
  model: "deepseek-chat",
  /** 每批歌曲数 */
  batchSize: 50,
  /** 打分范围 */
  scoreMin: 1,
  scoreMax: 10,
  /** 清理阈值：score ≤ 此值 → 进入建议清理 */
  cleanupThreshold: 3,
};

// ========== 场景标签定义 ==========

const SCENE_LABELS = [
  {
    key: "运动·Workout",
    name: "运动·Workout",
    description: "高能量、强节奏",
  },
  {
    key: "驾驶/旅行·On the Road",
    name: "驾驶/旅行·On the Road",
    description: "中速、开阔感",
  },
  {
    key: "专注·Focus",
    name: "专注·Focus",
    description: "纯器乐优先、无人声干扰",
  },
  {
    key: "深夜·Late Night",
    name: "深夜·Late Night",
    description: "低 BPM、情绪化、内省",
  },
  {
    key: "放松·Chill",
    name: "放松·Chill",
    description: "放松、舒适、周末氛围",
  },
  {
    key: "怀旧·Nostalgia",
    name: "怀旧·Nostalgia",
    description: "老歌回放、经典",
  },
];

const SCENE_KEYS = SCENE_LABELS.map((s) => s.key);

// ========== 歌单定义 ==========

const PLAYLISTS = {
  /** 小众歌单（元数据缺失） */
  niche: "小众·Hidden Gems",
  /** 建议清理（评分 ≤ 3） */
  cleanup: "建议清理",
};

// ========== 文件路径 ==========

const PATHS = {
  cookie: "data/cookie.txt",
  songs: "data/songs.json",
  results: "data/results.json",
  eval: "data/eval.json",
  trace: "data/trace.jsonl",
  runLog: "data/run.log",
  /** 阶段 1 验证脚本（阶段 2 完成后可删除） */
  phase1Script: "test-phase1.js",
};

// ========== Express 服务 ==========

const SERVER = {
  port: 9000,
  /** 端口被占时自动递增尝试 */
  portMaxRetry: 10,
  /** 自动打开浏览器 */
  autoOpen: true,
};

module.exports = {
  NETEASE_API_BASE,
  NETEASE_API_PORT,
  NETEASE_API_APP,
  RATE_LIMIT,
  LLM,
  SCENE_LABELS,
  SCENE_KEYS,
  PLAYLISTS,
  PATHS,
  SERVER,
};
