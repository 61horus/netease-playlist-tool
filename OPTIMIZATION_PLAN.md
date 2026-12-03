# 网易云歌单整理工具 — "下载即用，用完即删" 优化方案

> 撰写日期：2026-07-07  
> 状态：方案阶段，待评审  
> 前置阅读：DESIGN.md

---

## 目录

1. [项目定位](#一项目定位)
2. [现状诊断](#二现状诊断)
3. [优化目标](#三优化目标)
4. [架构变更概览](#四架构变更概览)
5. [核心设计：tool.js 向导编排器](#五核心设计tooljs-向导编排器)
6. [模块改动详情](#六模块改动详情)
7. [死代码与死依赖清理](#七死代码与死依赖清理)
8. [交付格式](#八交付格式)
9. [实施计划](#九实施计划)
10. [验证方案](#十验证方案)
11. [风险与预案](#十一风险与预案)

---

## 一、项目定位

### 从"工具"到"一次性消费品"

```
之前：npm install → npm start → npm run resume → ... → 手动删除文件夹
之后：下载 zip → 解压 → 双击 tool.cmd → 跟随向导 → 删除文件夹
```

**核心理念：** 这不是一个"安装"在你电脑上的软件，而是一个下载、使用、丢弃的一次性工具。就像超市买的一次性手套——用完就扔，不占空间。

**为什么不做网站了？**
- 每人一辈子用 1-2 次，没有复购价值
- 网易云非官方 API 从服务器 IP 批量调用会被风控
- 用户 Cookie 的存储和传输是法律灰色地带
- 比赛合规问题

**本地工具的优势：**
- 用户用自己的电脑扫码登录自己的网易云，数据不出本机
- 零服务器成本
- 比网站更适合比赛（数据合规项满分）

---

## 二、现状诊断

### 2.1 通过两路并行的代码审计发现的问题

| 严重度 | 问题 | 影响 |
|---|---|---|
| 🔴 致命 | **Netease API 子进程在 Ctrl+C 后变成孤儿进程** | 用户退出后端口 4001 仍被占用 |
| 🔴 致命 | **Express 服务器引用未被存储，无法优雅关闭** | 端口 9000 可能残留 |
| 🔴 致命 | **全项目 zero SIGINT/SIGTERM 处理** | 任何非正常退出都留垃圾进程 |
| 🟡 中等 | `open` npm 包从未被 import | node_modules 多了没必要的东西 |
| 🟡 中等 | `qrcode-terminal` npm 包从未被 import | 同上 |
| 🟡 中等 | 5 个脚本文件已是死代码 | 维护负担、混淆入口 |
| 🟡 中等 | LLM 分类串行，3-4 分钟无进度反馈 | 体验差，用户不知道是不是卡死了 |
| 🟢 轻微 | `data/` 目录 12 个垃圾文件 | 不干净 |
| 🟢 轻微 | 入口分散（6 个 npm scripts） | 不知道先跑哪个 |

### 2.2 已验证的正确实现（保留参考）

| 文件 | 值得借鉴的点 |
|---|---|
| `src/phase2-fetch.js` | **全项目唯一正确清理子进程的文件** — `finally` 块里调 `api.stop()` |
| `src/classifier.js` | guardrail + trace + MockProvider 设计良好，不用大改 |
| `src/netease.js` | Cookie 刷新、重试、限频逻辑成熟，接口不变 |
| `tests/classifier.test.js` | 11 个测试用例覆盖 guardrail 所有边界 |

---

## 三、优化目标

### 从用户视角定义"完成"

> 我是一个网易云用户，有 1000+ 首红心歌，太乱了。  
> 我在网上看到这个工具，下载了一个 zip。  
> 解压后双击了一个文件，终端弹出来。  
> 它一步步引导我：扫码→拉歌→AI分类→预览→创建歌单。  
> 大概 5 分钟后，手机网易云里多了几个歌单。  
> 我把文件夹删了，电脑上什么都没有留下。

### 量化目标

| 指标 | 现在 | 优化后 |
|---|---|---|
| 从下载到开始使用 | `git clone` + `npm install`（~2 min 需要 Node.js） | 解压 + 双击（~10s，不需要装任何东西） |
| 入口命令数 | 6 个 npm scripts | 1 种方式（双击或 `node tool.js`） |
| LLM 分类耗时 | 3-4 分钟 | 1-2 分钟（2 路并发） |
| 退出后残留进程 | 有（孤儿进程 bug） | 无 |
| 卸载方式 | 手动删文件夹（可能残留 data/ 不确定能不能删） | 工具内询问是否清理 → 删文件夹 |
| node_modules 死依赖 | 2 个 | 0 个 |
| 死代码文件 | 5 个 | 0 个 |

---

## 四、架构变更概览

### 4.1 改动总表

```
新建 (4)      tool.js          ← 根目录，唯一入口，向导编排器
              src/progress.js  ← 终端进度条类
              tool.cmd         ← Windows 双击启动
              OPTIMIZATION_PLAN.md  ← 本文档

修改 (4)      src/classifier.js  ← 加 concurrency + onProgress 回调
              src/server.js      ← 加 setApi() 注入 + stop() 导出
              src/config.js      ← 加 LLM.concurrency 配置
              package.json       ← 删 open、qrcode-terminal

删除 (6)      src/index.js           ← 被 tool.js 替代
              src/phase2-fetch.js    ← 死代码
              src/phase3-classify.js ← 死代码
              create-playlist.js     ← 死代码
              make-playlist.js       ← 死代码
              test-phase1.js         ← 阶段 1 已完成

数据清理       data/ 下 12 个垃圾文件

文档重写      README.md
```

### 4.2 改动前后的模块依赖关系

**改动前：**
```
index.js
  ├── netease.js   (独立启动子进程)
  ├── classifier.js
  └── server.js    (独立创建 netease 实例 → 启动第二个子进程!)
        └── netease.js
```
问题：index.js 创建一个 NeteaseAPI 实例（启动子进程 A），server.js 又创建另一个 NeteaseAPI 实例（启动子进程 B）。两个实例互不知道对方的存在。

**改动后：**
```
tool.js   ← 唯一入口
  ├── NeteaseAPI（）创建一次，注入给 server.js
  ├── DeepSeekProvider（，并行）
  ├── ProgressBar（实时进度）
  └── server.js（接收注入的 api，不自己创建）
```
关键变化：Netease API 子进程**只启动一次**，tool.js 和 server.js 共享同一个实例。

---

## 五、核心设计：tool.js 向导编排器

### 5.1 六个阶段

```
┌──────────────────────────────────────────────────────────────────┐
│                    tool.js 向导流程                                │
│                                                                   │
│  ┌──────────┐    ┌──────────┐    ┌──────────┐                    │
│  │ Phase 1  │───▶│ Phase 2  │───▶│ Phase 3  │                    │
│  │ 登录     │    │ 拉取歌单  │    │ LLM 分类 │                    │
│  │          │    │          │    │ 并行     │                    │
│  └──────────┘    └──────────┘    └──────────┘                    │
│       │               │               │                          │
│       ▼               ▼               ▼                          │
│  复用 cookie      跳过(已有数据)   跳过(已有数据)                   │
│  或               或               或                             │
│  扫码登录          拉取 1381 首     2 路并行                       │
│                                    进度条 + ETA                   │
│                                                      │           │
│  ┌──────────┐    ┌──────────┐    ┌──────────┐       │           │
│  │ Phase 6  │◀───│ Phase 5  │◀───│ Phase 4  │◀──────┘           │
│  │ 清理     │    │ 创建歌单  │    │ Web 预览 │                    │
│  │          │    │          │    │          │                    │
│  └──────────┘    └──────────┘    └──────────┘                    │
│       │               │               │                          │
│       ▼               ▼               ▼                          │
│  删 data/? ←─── 逐个歌单确认  ←───  注入共享 API                  │
│  提示删文件夹    网易云创建歌单       浏览器预览调整                │
│                                                                   │
└──────────────────────────────────────────────────────────────────┘
```

### 5.2 各阶段详解

#### Phase 1 — 登录

```
流程：
  尝试加载 data/cookie.txt
    ├─ 有效 → 输出 "复用登录 — 张三 (uid: xxx)" → 进入 Phase 2
    └─ 过期/不存在 → 启动扫码流程
         ├─ 生成二维码 → 保存 qr-code.png → 系统图片查看器打开
         ├─ 终端显示 "请用网易云 App 扫码登录"
         ├─ 每 2.5s 轮询扫码状态
         │    ├─ 800 → "等待扫码 (Xs)..."
         │    ├─ 801 → "已扫码，手机上点击确认"
         │    └─ 803 → "登录成功" → 保存 cookie → 进入 Phase 2
         └─ 超时 500s → 报错退出

设计决策：
  - 二维码用系统图片查看器打开（当前做法），而不是终端字符画
    理由：字符画 QR 码在 Windows 终端经常渲染错位，扫不出来
  - Cookie 过期自动重新扫码，不报错
```

#### Phase 2 — 拉取歌单

```
流程：
  检查 data/songs.json
    ├─ 存在且可解析 → 显示 "已有 1381 首歌曲缓存，跳过拉取"
    └─ 不存在 → 调用 NeteaseAPI.fetchAllSongs()
         ├─ getLikedSongIds() → 获取全部红心 ID
         ├─ getSongDetail(ids) → 分批获取详情（500首/批）
         ├─ 格式化 → 写 data/songs.json
         └─ 显示 "拉取完成: 1381 首"

设计决策：
  - 不做增量更新。这是"一次性工具"，不是"同步工具"
  - 要重新拉取？删除 songs.json 即可
```

#### Phase 3 — LLM 分类（核心改造）

```
流程：
  检查 data/results.json
    ├─ 存在且可解析 → 显示 "已有分类结果 (均分 7.2)，跳过分类"
    └─ 不存在 → 进入分类流程

  分类流程：
    1. 询问 DeepSeek API Key（支持环境变量 DEEPSEEK_API_KEY）
    2. 显示预估
       "共 1381 首，需分类 1358 首（23 首元数据缺失→小众歌单）
        28 批 (50首/批)，2 路并行，预计 60-90 秒"
    3. 启动并行分类，实时进度条：

       Classifying  ████████████░░░░░░░░░░  12/28  ETA 0:45  +24 ok / 1 fail
           ↑              ↑                    ↑        ↑         ↑
         前缀         进度条 (40字符宽)      批次数   预计剩余   本批结果

    4. 完成后显示统计
       "分类完成! 1358 首有效 + 23 首小众
        均分 7.2 | 放松 312首 | 深夜 289首 | 运动 156首 | ..."

    5. 生成音乐偏好总结（已有 summarizePreferences()）
       输出一段 200 字以内的自然语言分析

进度条设计：
  - 使用 process.stdout.write('\r...') 实现同行刷新
  - ETA 公式: (已耗时 / 已完成批数) × (剩余批数)
  - 前 2 批不显示 ETA（样本太小），显示 "--:--"
  - 宽度自适应 process.stdout.columns（-20 留给其他信息）

并行策略：
  - Worker Pool 模式：N 个 worker 共享一个队列
  - Worker 从队列取批 → 调 _processBatch → 完成 → 取下一批
  - _processBatch 内部 retry 保持不变（每个 worker 独立重试）
  - traceLog 用 fs.appendFileSync（Node.js 原生线程安全）
  - 默认 concurrency=2（config.js 可调）
  - 向后兼容：concurrency=1 即回到串行模式
```

#### Phase 4 — Web 预览

```
流程：
  1. 注入共享的 NeteaseAPI 实例到 server.js（不启动第二个子进程）
  2. 启动 Express 服务（端口 9000，自动递增）
  3. 自动打开浏览器 → http://localhost:9000
  4. 终端显示：
     "浏览器已打开，你可以：
      · 场景分类 Tab → 查看每个场景下的歌曲
      · 评分操作 Tab → 调整不合理的评分和分类
      · 标记要清理的低分歌曲（≤5 分）
      完成后回到这里按 Enter 继续..."
  5. 等待用户按 Enter
  6. 关闭 Express 服务器

设计决策：
  - 按 Enter 而非自动检测——用户可能在浏览器里调整很久
  - 关闭 Express 后，tool.js 继续到 Phase 5
  - server.js 仍可独立运行（向后兼容 npm run serve）
```

#### Phase 5 — 创建歌单

```
流程：
  1. 展示每个歌单的歌曲数量
     "将创建以下歌单：
      · 运动·Workout        156 首
      · 驾驶/旅行·On the Road  89 首
      · 专注·Focus           67 首
      · 深夜·Late Night      289 首
      · 放松·Chill           312 首
      · 怀旧·Nostalgia        78 首
      · 小众·Hidden Gems      23 首"

  2. 确认最低分数（默认 4 分，≤3 分的歌不加入歌单）
     "最低几分以上的歌曲加入歌单？(1-10, 默认 4): "

  3. 逐个歌单确认创建
     "创建「运动·Workout」? (156 首) [Y/n]: "
       ├─ n → 跳过
       └─ Y → 查旧同名歌单 → 删旧 → 建新 → 添加歌曲
              → "✅ 已创建「运动·Workout」(156 首)"

  4. 全部完成
     "✅ 全部创建完成！打开网易云 App 查看吧"

设计决策：
  - 逐个歌单确认（而非一键创建全部）——用户可能只想要其中几个
  - 先删旧后建新——和之前讨论的风险一样，但这里加了逐个确认
    极端情况下用户可以在删旧后取消后续，损失可控
  - 每步之间有 2 秒间隔（限频）
```

#### Phase 6 — 清理

```
流程：
  询问 "是否删除所有本地缓存数据？(cookie、歌曲列表、分类结果)
         删除后不影响已创建的网易云歌单。[y/N]: "
    ├─ y → 删除 data/cookie.txt, data/songs.json, data/results.json,
    │       data/trace.jsonl, data/run.log, qr-code.png, data/server.pid
    │       → "✅ 已清理"
    └─ N → 跳过

  输出：
  "🎉 全部完成！
   
   💡 提示：
   · 歌单已在你的网易云账号中
   · 删除本文件夹即可完全卸载，不留下任何痕迹
   · 感谢使用！"

设计决策：
  - 默认 N（不删）——防止误操作。如果用户不确定，留着也没关系
  - 删文件夹本身由用户在文件管理器中手动操作
    （程序不能删除自己正在运行的文件夹）
```

### 5.3 断点续传机制

如果用户中途关掉终端或 Ctrl+C 退出，重新运行 `tool.js` 时自动检测：

```
检测逻辑：
┌─────────────────────────────────────────────────────┐
│  cookie.txt   songs.json   results.json  →  从哪里开始  │
├─────────────────────────────────────────────────────┤
│     ✗             ✗             ✗        →  Phase 1  │
│     ✓             ✗             ✗        →  Phase 2  │
│     ✓             ✓             ✗        →  Phase 3  │
│     ✓             ✓             ✓        →  Phase 4  │
└─────────────────────────────────────────────────────┘

特殊处理：
  · 检测到有数据但 cookie 过期 → 重新扫码（Phase 1），复用 songs/results
  · 检测到 songs.json 属于另一个 uid → 提示并清空旧数据
  · 用户可以选择 "从头开始" → 删除所有缓存，从 Phase 1 开始
  · 用户可以选择 "退出" → 不删除任何东西
```

### 5.4 进程生命周期管理（修复孤儿进程 bug）

```
注册时机：tool.js 启动时立即注册
注册对象：SIGINT（Ctrl+C）、SIGTERM、uncaughtException

退出时执行（无论正常退出、Ctrl+C 还是崩溃）：
  1. 检查 api._proc 是否存在
     ├─ 存在 → 发送 SIGTERM → 等待 2s → 强制 SIGKILL
     └─ 不存在 → 跳过
  2. 检查 Express server 是否在监听
     ├─ 是 → server.close()
     └─ 否 → 跳过
  3. 删除临时文件
     · qr-code.png
     · data/server.pid
  4. 输出 "清理完成。你可以安全删除此文件夹。"
  5. process.exit()

设计决策：
  - 使用同一个 cleanup registry 处理所有退出路径
  - SIGKILL 作为兜底（2 秒后子进程还没退就强制杀）
  - 只在 tool.js 里注册，不污染其他模块
  - src/server.js 里旧的 PID 文件机制删除（tool.js 接管了）
```

---

## 六、模块改动详情

### 6.1 src/classifier.js — 并行分类

**改动范围：** `classify()` 方法

**不改动：**
- `_processBatch()` — 内部 retry + guardrail + trace 不变
- `buildSystemPrompt()` — prompt 不变
- `validateResult()` — guardrail 逻辑不变
- `traceLog()` — 日志格式不变
- `summarizePreferences()` — 偏好总结不变
- `MockProvider` — 调试用不变
- 所有 exports

**改动内容：**

```javascript
// 原来（串行）
async classify(songs) {
  for (const batch of batches) {
    const result = await this._processBatch(batch, total);
    allResults.push(...result.results);
  }
  return allResults;
}

// 之后（支持并发 + 进度回调）
async classify(songs, options = {}) {
  const { concurrency = 1, onProgress = null } = options;

  if (concurrency <= 1) {
    // 串行模式：行为完全不变，向后兼容
    // ... 和之前一模一样 ...
  } else {
    // Worker Pool 模式：
    // N 个 worker 共享一个索引计数器，各自从队列取批次
    // 每个 worker 内部独立调 _processBatch（包含自己的 retry）
    // onProgress 每完成一批就回调一次
  }
}
```

**并发安全的保证：**
- `_processBatch` 内部 `axios.post` 是无状态的，各 worker 独立
- `traceLog` 用 `fs.appendFileSync`，Node.js 保证原子写入顺序
- `buildSystemPrompt()` / `buildUserMessage()` 是纯函数，无副作用
- Worker pool 用简单的 `nextIndex++` 分配（单线程 JS 天然安全）

### 6.2 src/server.js — 接收注入 + 优雅关闭

**三处改动：**

**改动 1：接收外部 NeteaseAPI 实例**

```javascript
// 新增：模块级变量 + setter
let _externalApi = null;
function setApi(apiInstance) { _externalApi = apiInstance; }

// 修改 ensureApi()：
// 原来：总是自己 new NeteaseAPI().start()
// 之后：先检查 _externalApi，有就用，没有才自己创建
async function ensureApi() {
  if (_externalApi && _externalApi.cookie) {
    api = _externalApi;
    return api;
  }
  // ... 原有逻辑不变（独立运行时兜底）...
}
```

**改动 2：导出服务器引用实现优雅关闭**

```javascript
// 新增：模块级变量 + stop 函数
let _server = null;

// 在 start() 函数里，app.listen 成功后：
_server = srv;

async function stop() {
  return new Promise(resolve => {
    if (_server) _server.close(() => resolve());
    else resolve();
  });
}

// exports 新增 stop 和 setApi
module.exports = { app, start, stop, setApi };
```

**改动 3：删除 PID 文件机制**

server.js 第 25-46 行的 IIFE（杀旧进程、写 PID、exit 时删 PID）全部删除。这个机制有两个问题：
1. 依赖 `process.kill(oldPid)` 来杀旧进程——PID 可能已被复用
2. 无法杀 Netease API 子进程——只杀 Express 进程

tool.js 接管了真正的进程生命周期管理。

### 6.3 src/config.js — 新增配置

```javascript
// LLM 对象新增：
concurrency: 2,  // 并行 DeepSeek 批次数（1 = 串行）

// PATHS 对象增加显式路径：
uid: "data/songs.uid",
summary: "data/results.summary.txt",

// PATHS 对象删除：
phase1Script: "test-phase1.js",  // 死引用
```

### 6.4 src/progress.js — 进度条（新文件）

一个通用终端进度条类：

```javascript
class ProgressBar {
  constructor(total, { width, prefix })
  update(current, suffix)  // 刷新当前行
  done(suffix)             // 换行结束
}
```

**设计要点：**
- 用 `\r` 回到行首 + `process.stdout.write` 实现同行刷新（不刷屏）
- ETA 公式：`(Date.now() - startTime) / completed * remaining`
- 前 2 批不显示 ETA（显示 `--:--`），样本太小不准确
- 自适应终端宽度：`process.stdout.columns - 30`
- 零外部依赖——纯 ANSI 输出
- 所有输出走 `process.stdout`，不和 `console.log` 混用（避免闪烁）

---

## 七、死代码与死依赖清理

### 7.1 死代码文件（6 个）

| 文件 | 原来做什么 | 为什么可以删 |
|------|-----------|-------------|
| `src/index.js` | 旧主入口 | 被 tool.js 替代。`phase2-fetch.js` 里唯一正确的 `finally { api.stop() }` 模式已复用 |
| `src/phase2-fetch.js` | 阶段 2 入口 | 功能被 tool.js Phase 2 吸收 |
| `src/phase3-classify.js` | 阶段 3 入口 | 功能被 tool.js Phase 3 吸收 |
| `create-playlist.js` | 测试用创建歌单 | 功能被 server.js `/api/create-playlists` 替代 |
| `make-playlist.js` | 测试用创建歌单 | 同上，且实现与 create-playlist.js 高度重复 |
| `test-phase1.js` | 阶段 1 全量验证 | 阶段 1 已完成。config.js 本身有注释"阶段 2 完成后可删除" |

### 7.2 死依赖（2 个 npm 包）

| 包 | 证明是死代码 |
|---|---|
| `open` | 全局搜索 0 次 import。浏览器/图片打开实际用的是 `child_process.exec("start ...")` |
| `qrcode-terminal` | 全局搜索 0 次 import。二维码实际以 PNG 文件形式用系统图片查看器打开 |

**收益：** 删这两个包及其传递依赖，对 node_modules 体积影响不大（它们本身很小），但减少依赖树深度的安全风险（supply chain attack）。

### 7.3 data/ 垃圾文件（12 个）

```
data/chill-420.json              调试残留
data/chill-only.json              调试残留
data/chill-req.json               调试残留
data/night-req.json               调试残留
data/test-req.json                调试残留
data/test-req2.json               调试残留
data/results-4894505080.json      旧用户数据
data/songs-4894505080.json        旧用户数据
data/songs.uid                    不再需要（用户识别由 tool.js 处理）
data/server.pid                   PID 文件机制被移除
data/run.log                      运行时产生，加入 .gitignore
data/trace.jsonl                  运行时产生，保留（调试用）
```

保留的 data/ 文件：
- `cookie.txt` — 登录状态
- `songs.json` — 歌曲缓存
- `results.json` — 分类结果
- `eval.json` — 人工标注（开发者用）

---

## 八、交付格式

### 8.1 最终 zip 包结构

```
netease-playlist-tool.zip  (~35 MB 压缩)
│
├── tool.cmd               ← 双击启动（Windows）
├── tool.sh                ← 双击启动（Mac/Linux）
├── tool.js                ← 向导主程序
│
├── node/                  ← 便携 Node.js v18
│   └── node.exe           (Windows, ~28MB)
│
├── node_modules/          ← 预装依赖 (~46MB)
│   ├── @neteasecloudmusicapienhanced/
│   ├── axios/
│   └── express/
│
├── src/
│   ├── classifier.js
│   ├── server.js
│   ├── netease.js
│   ├── config.js
│   ├── utils.js
│   ├── progress.js        ← 新增
│   └── eval.js
│
├── public/
│   └── index.html
│
├── tests/
│   └── classifier.test.js
│
├── data/                  ← 空目录（运行时产生数据）
├── DESIGN.md
├── README.md
├── package.json
└── .gitignore
```

### 8.2 启动脚本

**tool.cmd（Windows）：**
```batch
@echo off
chcp 65001 >nul
cd /d "%~dp0"
"%~dp0node\node.exe" "%~dp0tool.js"
pause
```

**要点：**
- `chcp 65001` — 设置终端为 UTF-8，中文不乱码
- `%~dp0` — 无论从哪双击，都能找到正确路径
- `pause` — 程序结束后不闪退，用户可以看到最后输出
- 如果便携 Node.js 不存在 → 回退到系统 PATH 中的 node

### 8.3 打包脚本（独立，不影响运行代码）

需要一个 `build.js` 或 shell 脚本来组装 zip：

```
build 流程：
  1. 下载 Node.js Windows 便携版 zip
     https://nodejs.org/dist/v18.20.4/node-v18.20.4-win-x64.zip
  2. 解压到 node/ 目录
  3. npm install --production  （只装 dependencies，不装 devDependencies）
  4. 复制源码文件、tool.js、tool.cmd、README.md
  5. 删除 node_modules 中不必要的文件（.md, .map, tests, examples）
  6. 打成 zip
  7. 校验：解压到临时目录 → 运行 tool.cmd → 确认能启动
```

> 打包脚本不在本次代码改动范围内，单独开发。

---

## 九、实施计划

### 9.1 实施顺序（按依赖关系）

```
步骤 1 ──▶ 新建 src/progress.js          [无依赖, 15 min]
              │
步骤 2 ──▶ 修改 src/classifier.js         [依赖步骤 1, 30 min]
              │
步骤 3 ──▶ 修改 src/server.js             [无依赖, 20 min]
步骤 4 ──▶ 修改 src/config.js             [无依赖, 5 min]
              │
步骤 5 ──▶ 新建 tool.js                   [依赖步骤 1-4, 45 min]
              │
步骤 6 ──▶ 新建 tool.cmd                  [无依赖, 5 min]
步骤 7 ──▶ 修改 package.json              [无依赖, 5 min]
步骤 8 ──▶ 删除死代码文件 + 清理 data/     [无依赖, 10 min]
步骤 9 ──▶ 重写 README.md                 [依赖步骤 5, 20 min]
              │
步骤 10 ─▶ 跑测试 + 端到端验证             [依赖全部, 30 min]
```

**总估计：~3 小时**

### 9.2 向后兼容保证

| 旧用法 | 改动后能否继续用 | 说明 |
|---|---|---|
| `node src/server.js` | ✅ 能 | server.js 检测到无 setApi() 注入时自己创建 NeteaseAPI |
| `node src/eval.js` | ✅ 能 | classifier.classify() concurrency 默认 1，行为不变 |
| `node --test tests/classifier.test.js` | ✅ 能 | 测试只测 validateResult 和 buildSystemPrompt，不调 classify |
| `npm start` | ⚠️ 指向 tool.js | 在 package.json 里改成 `"start": "node tool.js"` |
| `npm run resume` | ❌ 取消 | 被 tool.js 的自动续传替代 |
| `npm run fetch` | ❌ 取消 | 被 tool.js Phase 2 替代 |

---

## 十、验证方案

### 10.1 自动化测试

```bash
# 分类器 guardrail 测试（11 个用例，不应受影响）
node --test tests/classifier.test.js

# 预期：11 passed, 0 failed
```

### 10.2 手动端到端验证清单

**基础流程：**
- [ ] 删除 `data/songs.json` 和 `data/results.json` → 运行 `node tool.js` → 从 Phase 1 开始
- [ ] 已有 `data/songs.json` 无 `data/results.json` → 从 Phase 3 开始
- [ ] 两者都有 → 从 Phase 4 开始
- [ ] 从头跑全程：登录 → 拉歌 → 分类 → 预览 → 创建 → 清理

**进程管理：**
- [ ] Ctrl+C 在分类进行中 → 子进程被杀，端口 4001 和 9000 都释放
- [ ] 正常完成流程 → 所有进程关闭
- [ ] 浏览器打开期间 Ctrl+C → 进程全部关闭（不残留）

**并行分类：**
- [ ] 进度条正常刷新（不刷屏，同行更新）
- [ ] ETA 在前 2 批显示 `--:--`，之后显示合理时间
- [ ] 串行模式（concurrency=1）仍正常工作
- [ ] 某批次 DeepSeek API 失败 → 不影响其他批次

**Web 预览：**
- [ ] server.js 使用注入的 NeteaseAPI（不启动第二个子进程）
- [ ] server.js 独立运行时（`node src/server.js`）仍自己创建 NeteaseAPI
- [ ] 修改场景标签、评分 → 即时保存 → 刷新不丢失

**歌单创建：**
- [ ] 逐个歌单确认创建 → 不跳过错过的歌单
- [ ] 输入 n 跳过某个歌单 → 其他歌单正常创建
- [ ] 网易云 App 中能看到新建的歌单

**清理：**
- [ ] 选 y → data/ 中 cookie、songs、results、trace 文件被删除
- [ ] 选 n → 数据保留，手动删文件夹即可

### 10.3 回归验证
- [ ] `node src/eval.js` 仍能正常工作（需要先填 eval.json）
- [ ] `node src/server.js` 独立运行 → `localhost:9000` 能打开
- [ ] 暗色/亮色主题切换正常（只有 Web UI，不用动）

---

## 十一、风险与预案

### 风险 1：DeepSeek 限流（并行调用时）

**场景：** 2 个 worker 同时发请求，DeepSeek 返回 429（Too Many Requests）

**现有保护：** `_processBatch` 内部 retry 3 次指数退避（1s → 3s → 9s）。两个 worker 各自独立重试，天然形成"错峰"效果。

**预案：** 如果限流频繁，把 `LLM.concurrency` 从 2 降回 1。不改代码，只改配置。

### 风险 2：便携 Node.js 在某些 Windows 版本上不兼容

**场景：** Windows 7 或 32 位系统

**预案：** `tool.cmd` 中检测 `node/node.exe` 是否存在，不存在则回退到系统的 `node` 命令。同时提供"需要 Node.js"的轻量版下载。

### 风险 3：用户删文件夹时 data/ 还在但其他已删

**场景：** 用户没有在 Phase 6 选 y 清理，手动删文件夹时看到 `data/` 里有自己的 cookie 犹豫不敢删

**预案：** Phase 6 的提示文案已经说明"删除本文件夹即可完全卸载"。README 中也强调这一点。

### 风险 4：歌单创建中途失败

**场景：** 前 3 个歌单创建成功，第 4 个失败

**当前行为：** tool.js Phase 5 逐个创建，失败一个抛出错误终止。已创建的不会回滚。

**判断：** 这个风险可以接受。因为：
- 已创建的歌单是对用户有用的（不是垃圾数据）
- 用户可以重新运行 tool.js，跳过 Phase 3-4，只重新创建失败的那个
- 重跑时会先删除旧同名歌单，不会产生重复

---

## 附录 A：和 DESIGN.md 的关系

DESIGN.md 是项目的完整设计文档（架构、接口、数据模型、实施计划），保持为主要参考。本优化方案是对 DESIGN.md 中 **Phase 4-6** 的技术转化——把"本地个人工具"这个定位做到极致。

两者关系：
- DESIGN.md → 描述"是什么"和"为什么"
- OPTIMIZATION_PLAN.md → 描述"怎么做"和"改什么"

## 附录 B：后续可选的增强（不在本次范围）

1. **macOS/Linux 支持**：tool.sh + 对应平台的便携 Node.js
2. **QQ 音乐 / Spotify 支持**：抽象 MusicProvider 接口，多平台接入
3. **Eval 数据标注**：人工标 30 首歌，跑 eval.js 出量化指标
4. **评分对比**：同一批歌用两个不同 prompt 分别分类，对比效果
5. **一键分享**：用户可导出歌单分享链接给朋友
