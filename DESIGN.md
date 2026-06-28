# 网易云歌单智能分类工具 — 开发设计文档

> **文档类型**：开发设计文档（Design Doc）  
> **替代**：REQUIREMENTS.md（需求阶段文档）  
> **面向读者**：AI Agent / 开发者  
> **状态**：设计完成，待开发  
> **最后更新**：2026-06-12

---

## 目录

1. [项目概述](#一项目概述)
2. [产品定义](#二产品定义)
3. [系统架构](#三系统架构)
4. [网易云 API 层设计](#四网易云-api-层设计)
5. [LLM 分类层设计](#五llm-分类层设计)
6. [前端界面设计](#六前端界面设计)
7. [Express 服务端设计](#七express-服务端设计)
8. [数据模型设计](#八数据模型设计)
9. [文件结构与模块划分](#九文件结构与模块划分)
10. [执行流程](#十执行流程)
11. [工程规范](#十一工程规范)
12. [验收清单](#十二验收清单)

---

## 一、项目概述

### 1.1 背景

用户网易云音乐「我喜欢的音乐」（红心歌单）有 1000+ 首歌，是近 10 年积累。风格跨度大、太杂，按心情随机播放体验差。

### 1.2 目标

1. **按风格分类** → 自动归入 13 个预设风格歌单
2. **按场景分类** → 自动归入 6 个预设场景歌单
3. **打分** → 1-10 分，低分（≤3）放入「建议清理」歌单，不纳入分类
4. **直接创建歌单** → 结果在网易云账号中创建为新歌单
5. **Web 交互界面** → 本地 Web 界面预览结果并手工调整，确认后创建

---

## 二、产品定义

### 2.1 输出产物

#### 风格歌单（13 个）

| # | 歌单名 — 网易云显示名称 | 覆盖范围 |
|---|-------------------------|----------|
| 1 | 流行·Pop | 华语流行、欧美流行、日韩流行、Dance-Pop、Synth-Pop |
| 2 | 摇滚·Rock | 经典摇滚、独立摇滚、另类摇滚、英伦、朋克、后朋、Grunge |
| 3 | 电子·Electronic | House、Techno、Trance、Dubstep、EDM、IDM、电子流行 |
| 4 | 嘻哈·Hip-Hop | 中文说唱、欧美说唱、Trap、Boom Bap、Drill |
| 5 | R&B/灵魂·R&B/Soul | 当代 R&B、90s R&B、Neo-Soul、Funk、Motown |
| 6 | 民谣·Folk | 城市民谣、Indie Folk、校园民谣、传统民谣 |
| 7 | 爵士·Jazz | 标准爵士、融合爵士、Bossa Nova、Smooth Jazz、酸爵士 |
| 8 | 金属·Metal | 重金属、激流、新金属、金属核、工业金属、死/黑 |
| 9 | 后摇/氛围·Post-Rock/Ambient | 后摇、氛围音乐、器乐摇滚、drone、实验 |
| 10 | 古典/纯音乐·Classical/Instrumental | 古典乐、钢琴独奏、弦乐、轻音乐、新世纪 |
| 11 | ACG/影视原声·OST/ACG | 动漫 OP/ED、游戏原声、电影配乐、BGM |
| 12 | 国风/古风·Chinese Style | 古风、国风、中国风电音、戏腔、民乐融合 |
| 13 | 其他·Other | 雷鬼、乡村、拉丁、世界音乐、实验噪音、无法归类 |

#### 场景歌单（6 个）

| # | 歌单名 | 覆盖范围 |
|---|--------|----------|
| 1 | 运动·Workout | 高能量、强节奏 |
| 2 | 驾驶/旅行·On the Road | 中速、开阔感 |
| 3 | 专注·Focus | 纯器乐优先、无人声干扰 |
| 4 | 深夜·Late Night | 低 BPM、情绪化、内省 |
| 5 | 放松·Chill | 放松、舒适、周末氛围 |
| 6 | 怀旧·Nostalgia | 老歌回放、经典 |

#### 清理歌单（1 个）

| # | 歌单名 | 入选条件 |
|---|--------|----------|
| 1 | 建议清理 | 评分 ≤ 3 分 + 元数据缺失无法分类的歌曲 |

### 2.2 分类规则

- **软分类（多标签）**：一首歌可同时属于多个风格和多个场景
- **清理阈值**：评分 ≤ 3 分 → 不纳入任何分类歌单，仅出现在「建议清理」
- **元数据底线**：缺歌名或艺人名 → 直接归入「建议清理」，不送 LLM
- **不取消红心**：「建议清理」中的歌曲不从原收藏移除，用户自行决定

### 2.3 打分标准

| 维度 | 说明 |
|------|------|
| 同类品质 | 在同风格/同艺人作品中是否明显弱于代表作 |
| 制作水准 | 编曲、录音质量，有无廉价 MIDI 感 |
| 收藏合理性 | 经典/热歌/场景搭配，还是"随手点完再也没听过" |
| 持久性 | 经受时间考验，还是短暂爆火后过气 |
| 艺人作品比例 | 同一歌手多首收藏中识别凑数之作 |

| 分数段 | 含义 |
|--------|------|
| 7-10 | 经典/代表作/制作精良/有收藏价值 |
| 4-6 | 还行，能听，中规中矩 |
| 1-3 | 平庸/过气/凑数/粗糙，建议清理 |

---

## 三、系统架构

### 3.1 整体架构图

```
                          ┌──────────────────────┐
                          │    用户 (主流程)       │
                          └──────────┬───────────┘
                                     │
                          ┌──────────▼───────────┐
                          │    Node.js 主进程      │
                          │    (src/index.js)     │
                          └──────────┬───────────┘
                                     │
        ┌────────────┬───────────────┼───────────────┬────────────┐
        │            │               │               │            │
  ┌─────▼──────┐ ┌───▼────┐ ┌───────▼──────┐ ┌─────▼─────┐ ┌───▼──────┐
  │ netease.js │ │classifier│ │  server.js  │ │ config.js │ │public/   │
  │ 网易云API   │ │ LLM分类  │ │Express 服务  │ │ 配置常量   │ │index.html│
  │ 封装层      │ │ DeepSeek │ │ + API 路由  │ │           │ │前端界面   │
  └─────┬──────┘ └───┬────┘ └───────┬──────┘ └───────────┘ └───┬──────┘
        │            │               │                          │
  ┌─────▼──────┐ ┌───▼────────┐ ┌───▼──────────┐               │
  │ 网易云音乐   │ │ DeepSeek V3│ │  浏览器       │◄──────────────┘
  │ API 服务器  │ │ API        │ │  localhost    │
  └────────────┘ └────────────┘ └───────────────┘
```

### 3.2 三个阶段

| 阶段 | 描述 | 产物 |
|------|------|------|
| **Phase 1 — 采集** | 扫码登录 → 获取红心列表 → 提取元数据 | `data/songs.json` |
| **Phase 2 — 分类** | 元数据检查 → 分批送 LLM → 汇总结果 | `data/results.json` |
| **Phase 3 — 交互** | 启动 Express → 用户预览/调整 → 确认创建歌单 | 网易云歌单 |

### 3.3 关键设计决策

| 决策 | 理由 |
|------|------|
| Node.js 单一进程 | 无需多进程隔离（SPlayer 用 Electron 多进程是因为要播放音频 + 系统集成） |
| JSON 文件存储 | 一次性工具无需数据库（SPlayer 用 SQLite 是因为要索引本地音乐库） |
| 单一 HTML 前端 | 无构建工具、无框架依赖；原生 JS + CSS 完全够用（SPlayer 用 Vue + Naive UI 是重型播放器的需要） |
| Express 内嵌服务 | 既托管前端页面又提供 API，一个端口搞定 |
| 50 首/批 LLM 调用 | 平衡 context 利用率与错误隔离 |

---

## 四、网易云 API 层设计

> **参考来源**：SPlayer (`imsyy/SPlayer`) 的 `src/api/` 和 `src/utils/request.ts` 提供了成熟的网易云 API 调用模式。本章设计直接借鉴其接口定义和请求封装。

### 4.1 依赖

- **网易云 API SDK**：`@neteasecloudmusicapienhanced/api`（v4.34+）
  - 社区维护的活跃 fork（原版 `Binaryify/NeteaseCloudMusicApi` 已于 2024 年停止维护）
  - 仓库：`NeteaseCloudMusicApiEnhanced/api-enhanced`
  - SPlayer 使用同一 SDK → 接口调用方式已验证可行
- **HTTP 客户端**：`axios` + `axios-retry`

### 4.2 需要调用的接口

参考 SPlayer 的 API 模块划分，我们需要的接口：

#### 登录模块（参考 SPlayer `src/api/login.ts`）

```
qrKey()           → GET  /login/qr/key       → 获取二维码 key
qrCreate(key)     → GET  /login/qr/create    → 生成二维码（返回二维码图片 URL）
checkQr(key)      → GET  /login/qr/check     → 轮询扫码状态
getLoginState()   → GET  /login/status       → 获取当前登录状态
```

**扫码流程**：
```
1. qrKey() → { unikey }
2. qrCreate(unikey) → { qrimg }  // 二维码图片 base64
3. 终端输出二维码（ASCII 或图片）
4. 轮询 checkQr(unikey)，间隔 2s
   - 返回 800 → 未扫码，继续轮询
   - 返回 801 → 已扫码待确认
   - 返回 802 → 已授权（登录信息注入 Cookie）
   - 返回 803 → 已过期，需重新生成
```

#### 用户数据模块（参考 SPlayer `src/api/user.ts`）

```
userLike(uid)     → GET  /likelist?uid={uid}  → 获取「我喜欢的音乐」完整列表
userAccount()     → GET  /user/account        → 获取用户信息（含 uid）
userPlaylist(uid) → GET  /user/playlist       → 获取用户所有歌单（用于重跑时查找旧歌单）
```

**`/likelist` 返回数据结构**：
```json
{
  "code": 200,
  "ids": [123456, 234567, ...],        // 所有红心歌曲 ID 数组
  "checkpoint": "..."                   // 分页标记
}
```

#### 歌曲模块（参考 SPlayer `src/api/song.ts`）

```
songDetail(ids)   → POST /song/detail  → 批量获取歌曲详情
```

**`/song/detail` 入参**：
```json
{
  "ids": "123456,234567,345678"  // 逗号分隔的 ID 字符串，单次最多约 1000 首
}
```

**返回数据结构（我们需要的字段）**：
```json
{
  "songs": [
    {
      "id": 123456,
      "name": "七里香",
      "ar": [{ "name": "周杰伦" }],
      "al": { "name": "七里香", "publishTime": 1090828800000 },
      "dt": 299000
    }
  ]
}
```

**字段映射**：
| 网易云字段 | 提取为 | 说明 |
|-----------|--------|------|
| `id` | `id` | 歌曲唯一标识 |
| `name` | `name` | 歌名 |
| `ar[].name` | `artist` | 艺人名（多人用 `/` 连接） |
| `al.name` | `album` | 专辑名 |
| `al.publishTime` | `year` | 发行年份（从时间戳提取） |
| `dt` | `duration` | 时长（毫秒转秒） |

> **注意**：`/song/detail` 支持批量 ID，理论上一次调用即可获取全部 1000+ 首的详情。如果返回不完整，则分批获取，每批 500 首。

#### 歌单模块（参考 SPlayer `src/api/playlist.ts`）

```
createPlaylist(name)          → GET  /playlist/create?name={name}          → 创建歌单，返回 playlist id
deletePlaylist(id)            → GET  /playlist/delete?id={id}              → 删除歌单
playlistTracks(pid, tracks)   → POST /playlist/tracks                      → 批量添加歌曲到歌单
```

**`playlistTracks` 入参**：
```json
{
  "pid": 123456789,
  "tracks": "123,456,789",       // 逗号分隔的歌曲 ID
  "op": "add"
}
```

### 4.3 请求封装设计

参考 SPlayer 的 `src/utils/request.ts` 模式：

```javascript
// netease.js 内部实现伪代码
const axios = require('axios');
const axiosRetry = require('axios-retry');

const client = axios.create({
  baseURL: 'https://music.163.com/api',  // 或通过 NeteaseCloudMusicApi 代理
  withCredentials: true,
  timeout: 15000,
});

// 重试配置（参考 SPlayer）
axiosRetry(client, { retries: 3 });

// 请求拦截器：自动附加 Cookie
client.interceptors.request.use((config) => {
  if (cookie) {
    config.params = { ...config.params, cookie };
  }
  return config;
});

// 响应拦截器：错误静默处理
client.interceptors.response.use(
  (res) => res,
  (error) => {
    // 超时/网络错误 → 返回 null 而非 reject
    if (error.code === 'ECONNABORTED' || error.message.includes('timeout')) {
      return Promise.resolve({ data: null });
    }
    return Promise.reject(error);
  }
);
```

### 4.4 限频与容错

| 策略 | 参数 |
|------|------|
| 请求间隔 | 500ms（介于"不被风控"和"别太慢"之间） |
| 重试 | 3 次指数退避（1s → 3s → 9s），仅针对 429 / 503 |
| 超时 | 单次请求 15 秒 |
| 风控 | 检测到风控响应 → 暂停 5 分钟 → 提示用户 → 手动继续 |

### 4.5 API 调用量估算

| 操作 | 调用次数 | 备注 |
|------|---------|------|
| 获取红心列表 | 1 次 | `/likelist` 返回全部 ID |
| 获取歌曲详情 | 1-3 次 | `/song/detail` 支持批量，500 首/批 |
| 获取用户歌单 | 1 次 | 用于重跑时查找旧分类歌单 |
| 创建歌单 | 最多 20 次 | 空分类跳过 |
| 添加歌曲 | 最多 20 次 | 每个歌单一次批量添加 |
| 删除旧歌单 | 最多 20 次 | 仅重跑时触发 |
| **合计** | **约 50-65 次** | |

---

## 五、LLM 分类层设计

### 5.1 模型选择

| 选项 | 结论 |
|------|------|
| 首选 | **DeepSeek V3**（用户自有 API Key） |
| 架构 | **Provider-agnostic**（抽象接口，支持替换为通义千问 / Claude 等） |

### 5.2 输入与输出

#### 输入（每首歌）

```
歌名 / 艺人 / 专辑名 / 时长(秒) / 发行年份

不包含：网易云自带风格标签（质量参差不齐，不喂给 LLM）
```

#### 输出（每首歌）

```json
{
  "index": 0,
  "styles": ["流行·Pop", "R&B/灵魂·R&B/Soul"],
  "scenes": ["深夜·Late Night"],
  "score": 7
}
```

- `styles`：从 13 个风格标签中选择，可多选（空数组 = 归入 "其他·Other"）
- `scenes`：从 6 个场景标签中选择，可多选
- `score`：整数 1-10

### 5.3 批量策略

| 参数 | 值 | 说明 |
|------|-----|------|
| 每批歌曲数 | 50 首 | 平衡 context 利用率和错误隔离 |
| 总批数（1000 首） | ~20 批 | |
| 单批 input tokens | ~5000 | 含完整的 System Prompt |
| 单批 output tokens | ~1500 | JSON 数组 |
| 总 tokens | ~130K | |
| 估算成本 | ~¥0.39 | DeepSeek V3 定价 ¥1/M input + ¥2/M output |

### 5.4 System Prompt 结构

```
System:
你是一个资深音乐评论家。根据给定的歌曲信息，完成以下任务：

1. 从以下 13 个风格标签中选择合适的（可多选，[] 表示都不匹配则留空）：
   [13 个风格的名称和覆盖范围]

2. 从以下 6 个场景标签中选择合适的（可多选，[] 表示都不匹配则留空）：
   [6 个场景的名称和覆盖范围]

3. 对歌曲打分（1-10 整数），评判标准：
   - 7-10: 经典/代表作/制作精良/有明确收藏价值
   - 4-6: 还行，能听，中规中矩
   - 1-3: 平庸/过气网红歌/同艺人凑数之作/制作粗糙
   评分参考维度：[5 个维度的说明]

返回严格 JSON 数组格式，不做任何额外说明。

User:
[50 首歌的数据，每行: index | 歌名 | 艺人 | 专辑 | 时长 | 年份]
```

### 5.5 Provider 接口抽象

```javascript
// classifier.js 接口设计
class BaseProvider {
  async classify(songs) { throw new Error('Not implemented'); }
}

class DeepSeekProvider extends BaseProvider {
  constructor(apiKey) { ... }
  async classify(songs) {
    // 分批 50 首
    // 构建 prompt
    // POST https://api.deepseek.com/v1/chat/completions
    // 解析 JSON 返回
  }
}

// 扩展其他 provider 只需实现 classify 方法
class QwenProvider extends BaseProvider { ... }
class ClaudeProvider extends BaseProvider { ... }
```

### 5.6 API Key 输入

- 在 Web 界面中填写（`/api/config` POST）
- 仅保存在前端内存中，不写入磁盘
- 页面刷新后需重新填写

---

## 六、前端界面设计

### 6.1 技术方案

| 项 | 决策 |
|----|------|
| 文件 | 单一 `public/index.html`，内联 CSS + JS |
| 框架 | 无框架，原生 JavaScript |
| 样式 | 手写 CSS，CSS 变量驱动主题 |
| 图标 | Emoji（不引入图标库） |
| 依赖 | 零外部前端依赖 |

### 6.2 视觉风格

**网易云原生感**：

- 背景：深色（`#1a1a1a` 或接近网易云暗色模式底色）
- 强调色：网易红 `#C62F2F`
- 字体：`-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
- 歌单侧边栏：仿网易云播放列表样式（圆角卡片、灰色悬停态）
- 暗色模式：默认 `prefers-color-scheme: dark`，提供手动切换按钮

**CSS 变量方案**（参考 SPlayer 主题系统）：

```css
:root {
  --bg-primary: #1a1a1a;
  --bg-secondary: #242424;
  --bg-hover: #2e2e2e;
  --text-primary: #e0e0e0;
  --text-secondary: #999;
  --accent: #C62F2F;
  --border: #333;
}

/* prefers-color-scheme: light 时覆盖 */
@media (prefers-color-scheme: light) {
  :root { /* 浅色变量 */ }
}

/* 手动切换时通过 JS 设置 data-theme 属性 */
[data-theme="dark"] { /* 深色变量 */ }
[data-theme="light"] { /* 浅色变量 */ }
```

### 6.3 页面结构

#### 导航栏

```
┌─────────────────────────────────────────────────────────────┐
│  🎵 网易云歌单整理工具                      [◑ 暗色模式]     │
│─────────────────────────────────────────────────────────────│
│  [风格分类] [场景分类] [建议清理(70)] [📊 统计总览]          │
└─────────────────────────────────────────────────────────────┘
```

- 4 个 Tab，默认选中「风格分类」
- 「建议清理」Tab 显示清理歌单中的歌曲数量

#### 风格/场景 Tab 布局（三栏）

```
┌──────────────┬────────────────────────────┬──────────────┐
│  分类侧边栏    │        歌曲列表               │   歌曲详情    │
│  (约 200px)  │                            │   (约 280px) │
│              │  [🔍 搜索...] [评分: 全部▾]  │              │
│ 流行·Pop  156│ ────────────────────────── │ 歌名: 七里香  │
│ 摇滚·Rock  42│ 七里香 - 周杰伦      ⭐9   │ 艺人: 周杰伦 │
│ 电子·Elec 23│ Bohemian... - Queen  ⭐10  │ 专辑: 七里香 │
│ 嘻哈·HipH 89│ 某首低分歌 - 某艺人  ⭐2   │ 时长: 4:59  │
│ R&B/灵魂  34│ ...                        │ 年份: 2004  │
│ ...         │                            │              │
│              │                            │ 风格标签:     │
│              │                            │ [✓] 流行·Pop │
│              │                            │ [✓] R&B/灵魂 │
│              │                            │ [ ] 摇滚·Rock│
│              │                            │ ...          │
│              │                            │              │
│              │                            │ 场景标签:     │
│              │                            │ [✓] 深夜     │
│              │                            │ [ ] 放松     │
│              │                            │ ...          │
│              │                            │              │
│              │                            │ 评分: [9 ▾]  │
└──────────────┴────────────────────────────┴──────────────┘
```

#### 建议清理 Tab 布局（两栏）

与风格/场景 Tab 相同，但不显示分类侧边栏。直接显示所有 ≤3 分的歌曲列表。
中间歌曲列表可搜索/筛选，右侧详情面板可「捡回」歌曲（勾选分类标签即视为捡回，评分自动改为 5）。

#### 统计总览 Tab 布局

```
┌─────────────────────────────────────────────────────────┐
│   [◀ 风格分布]   [场景分布 ▶]          ← 切换按钮        │
│                                                         │
│       ┌──────────────┐                                 │
│      ╱    42.3%      ╲    流行·Pop ──── 156 首         │
│     ╱    (圆环图)     ╲   摇滚·Rock ────  42 首         │
│    │    风格分布       │   电子·Elec ────  23 首         │
│     ╲                ╱   嘻哈·HipH ────  89 首         │
│      ╲              ╱    ...                           │
│       └──────────────┘                                  │
│                                                         │
│   总计: 930 首（已排除清理 70 首）                        │
│                                                         │
│   ─────────────────────────────────────────────────    │
│   评分分布: ⭐7-10  620 首  ██████████████████░  62%    │
│            ⭐4-6   310 首  ████████░░░░░░░░░░  31%    │
│            ⭐1-3    70 首  ████░░░░░░░░░░░░░░   7%    │
└─────────────────────────────────────────────────────────┘
```

**圆环图实现**：使用 Canvas API 绘制，无需引入图表库。

- 百分比数字写在圆环内部（字号大、居中）
- 每个扇区用不同颜色区分（13 种颜色预定义）
- 图例在圆环右侧，格式：`歌单名 ———— N 首`
- 风格/场景两张图通过切换按钮切换，默认显示风格
- [ ]中的百分比不换算，直接显示 `N首 / 总计 * 100%`

### 6.4 交互设计

#### 分类侧边栏
- 点击分类名 → 右侧歌曲列表更新为该分类下的歌曲
- 分类名后显示歌曲数量

#### 歌曲列表
- **紧凑模式**：一行一首，格式为 `歌名 - 艺人  ⭐评分`
- **搜索**：输入歌名或艺人名 → 即时过滤（前端本地过滤，无需请求后端）
- **评分筛选**：下拉选择「全部 / ⭐7-10 / ⭐4-6 / ⭐1-3」
- **点击歌曲** → 右侧详情面板渲染该歌曲信息
- **无批量操作**（全量已由 LLM 自动分类，逐首微调即可）

#### 歌曲详情面板
- 显示歌名、艺人、专辑、时长、年份
- **风格标签**：13 个 checkbox，已分配的默认勾选，点击切换（即时保存）
- **场景标签**：6 个 checkbox，同上
- **评分调整**：下拉选择 1-10，即时保存
- 每次修改通过 `POST /api/save` 写回 `results.json`

#### 底部操作栏
- `[重新运行分类]` → 弹出确认 → 调用 `/api/reclassify` → 清空当前结果 → 重新跑 LLM
- `[导出 JSON]` → 下载当前 `results.json`
- `[🎵 创建歌单到网易云]` → 弹出确认对话框（列出即将创建的 20 个歌单及歌曲数）→ 确认后调用 `/api/create-playlists`

### 6.5 数据交互

前端通过 `fetch` 与 Express 后端通信：

```
GET  /api/results          → 加载分类结果，渲染页面
POST /api/save             → 保存单首修改 { songId, changes }
POST /api/create-playlists → 触发歌单创建
GET  /api/stats            → 获取统计数据（用于统计总览 Tab）
GET  /api/config           → 获取当前配置
POST /api/config           → 更新配置（含 LLM API Key）
POST /api/reclassify       → 重新运行 LLM 分类
```

---

## 七、Express 服务端设计

### 7.1 技术选型

| 项 | 选择 |
|----|------|
| 框架 | Express（轻量、生态成熟） |
| 端口 | `localhost:3000`（或自动寻找可用端口） |
| 启动时机 | Phase 2（LLM 分类）完成后自动启动 |
| 浏览器打开 | 使用 `open` 包自动打开 `http://localhost:3000` |

### 7.2 API 路由

| 路由 | 方法 | 入参 | 返回 | 说明 |
|------|------|------|------|------|
| `/` | GET | — | HTML | 返回 `public/index.html` |
| `/api/results` | GET | — | `ResultsData` | 完整分类结果 |
| `/api/save` | POST | `{ songId, changes }` | `{ ok: true }` | 保存单首修改 |
| `/api/create-playlists` | POST | — | `{ playlists: [...] }` | 创建歌单 |
| `/api/stats` | GET | — | `StatsData` | 统计数据 |
| `/api/config` | GET | — | `ConfigData` | 获取配置 |
| `/api/config` | POST | `{ key, provider, ... }` | `{ ok: true }` | 更新配置 |
| `/api/reclassify` | POST | `{ prompt? }` | `{ ok: true }` | 重新运行 LLM 分类 |

### 7.3 create-playlists 接口逻辑

```
1. 读取 results.json
2. 获取用户现有歌单列表（userPlaylist）
3. 查找并删除旧分类歌单（按歌单名精确匹配）
4. 构建歌单创建任务列表：
   - 遍历 13 个风格标签 → 收集有歌曲的标签 → 创建歌单
   - 遍历 6 个场景标签 → 收集有歌曲的标签 → 创建歌单
   - score ≤ 3 的歌曲 → 创建「建议清理」歌单
5. 逐个创建歌单（createPlaylist），间隔 500ms
6. 逐个添加歌曲（playlistTracks，批量添加），间隔 500ms
7. 返回创建结果摘要
```

### 7.4 错误处理

- 单个歌单创建/添加失败不影响其他歌单
- 通过 `AbortController` 支持前端取消操作
- 返回详细的成功/失败统计

---

## 八、数据模型设计

### 8.1 songs.json（原始歌曲元数据）

```json
[
  {
    "id": 123456,
    "name": "七里香",
    "artist": "周杰伦",
    "album": "七里香",
    "duration": 299,
    "year": 2004
  }
]
```

### 8.2 results.json（LLM 分类结果 + 用户修改）

```json
[
  {
    "id": 123456,
    "name": "七里香",
    "artist": "周杰伦",
    "album": "七里香",
    "duration": 299,
    "year": 2004,
    "styles": ["流行·Pop", "R&B/灵魂·R&B/Soul"],
    "scenes": ["深夜·Late Night"],
    "score": 9,
    "inCleanup": false
  }
]
```

**字段说明**：

| 字段 | 类型 | 来源 | 说明 |
|------|------|------|------|
| `id` | number | 网易云 | 歌曲 ID |
| `name` | string | 网易云 | 歌名 |
| `artist` | string | 网易云 | 艺人名 |
| `album` | string | 网易云 | 专辑名 |
| `duration` | number | 网易云 | 时长（秒） |
| `year` | number | 网易云 | 发行年份 |
| `styles` | string[] | LLM / 用户修改 | 风格标签列表 |
| `scenes` | string[] | LLM / 用户修改 | 场景标签列表 |
| `score` | number | LLM / 用户修改 | 评分 1-10 |
| `inCleanup` | boolean | 系统判定 | `score ≤ 3` 或元数据缺失 |

### 8.3 config（运行时配置）

```json
{
  "deepseekApiKey": "",
  "threshold": 3,
  "batchSize": 50,
  "provider": "deepseek"
}
```

- `deepseekApiKey`：Web 界面填写，仅内存保存
- `threshold`：清理阈值，默认 3
- `batchSize`：LLM 批处理大小，默认 50
- `provider`：LLM provider 选择

---

## 九、文件结构与模块划分

```
D:\Create\Begin\
├── src/
│   ├── index.js            # 主入口：流程编排（Phase 1 → 2 → 3）
│   ├── config.js           # 配置常量（歌单定义、API 端点、阈值）
│   ├── netease.js          # 网易云 API 封装
│   │                       #   - login()        扫码登录流程
│   │                       #   - getLikedSongs() 获取红心列表
│   │                       #   - getSongDetail() 获取歌曲详情
│   │                       #   - createPlaylist() 创建歌单
│   │                       #   - deletePlaylist() 删除歌单
│   │                       #   - addTracks()     添加歌曲
│   │                       #   - getUserPlaylists() 获取用户歌单
│   ├── classifier.js       # LLM 分类模块
│   │                       #   - BaseProvider 抽象类
│   │                       #   - DeepSeekProvider 实现
│   │                       #   - classify() 批量分类入口
│   ├── server.js           # Express 本地服务器
│   │                       #   - 静态文件服务
│   │                       #   - /api/* 路由处理
│   └── utils.js            # 工具函数（延迟、重试、日志、时间戳转换）
├── public/
│   └── index.html          # 前端单页面（内联 CSS + JS）
├── data/                   # 运行时生成，.gitignore
│   ├── songs.json          # 原始歌曲元数据
│   └── results.json        # LLM 分类结果
├── .gitignore
├── package.json
└── DESIGN.md               # 本文档
```

### 模块依赖关系

```
index.js
  ├── config.js          （无依赖）
  ├── utils.js           （无依赖）
  ├── netease.js         （依赖 config.js, utils.js）
  │     └── 使用 axios, axios-retry
  ├── classifier.js      （依赖 config.js, utils.js）
  │     └── 使用 axios（调用 DeepSeek API）
  └── server.js          （依赖 config.js, netease.js）
        └── 使用 express
```

---

## 十、执行流程

### 10.1 用户操作流程

```
1.  终端执行: npm start
2.  终端显示二维码 → 手机网易云 App 扫码授权
3.  登录成功 → 终端提示 "正在获取红心列表..."
4.  获取完成 → 提示 "1000 首歌曲信息获取完成"
5.  提示 "请输入 DeepSeek API Key:"（或提示在 Web 界面中填写）
6.  批量 LLM 分类 → 终端进度 "批次 3/20..."
7.  分类完成 → 终端提示 "分类完成，浏览器已打开"
8.  [浏览器自动打开 http://localhost:3000]
9.  用户在 Web 界面浏览分类结果
    - 切换风格/场景 Tab 查看
    - 搜索歌曲、按评分筛选
    - 点击歌曲修改分类或评分
    - 查看统计总览
10. 满意后点击「🎵 创建歌单到网易云」
11. 确认弹窗 → 确认
12. 终端显示创建进度 → 完成
13. 终端显示结果摘要
14. 浏览器显示成功页面
```

### 10.2 重跑流程

```
1. 在 Web 界面点击「重新运行分类」
2. 可选择性修改 prompt / 阈值参数
3. 确认 → 后端重新调用 LLM
4. 旧 results.json 自动备份为 results.backup.json
5. 新分类结果覆盖 results.json
6. 前端自动刷新显示
7. 确认无误后再次点击「创建歌单」
8. 后端自动删除旧分类歌单 → 创建新歌单 → 添加歌曲
```

### 10.3 异常处理流程

| 异常 | 处理 |
|------|------|
| 扫码超时（5 分钟） | 提示过期，重新生成二维码 |
| 登录状态丢失 | 提示重新扫码 |
| 红心列表为空 | 提示 "未获取到红心歌曲，请确认账号正确" |
| 某首歌曲详情获取失败 | 标记为元数据缺失 → 归入清理列表 |
| LLM API 调用失败（某批次） | 重试 3 次 → 仍失败则跳过该批次 → 在结果中标记 |
| 网易云创建歌单失败 | 记录失败歌单 → 继续创建其余 → 最后汇总报告 |
| 网络中断 | 暂停 → 提示用户检查网络 → 支持断点续跑 |

---

## 十一、工程规范

### 11.1 代码规范（参考 SPlayer `AGENTS.md`）

| 规范 | 要求 |
|------|------|
| 注释语言 | **中文** |
| 代码风格 | Prettier：双引号、尾逗号、2 空格缩进、100 字符宽 |
| Lint | ESLint，零警告 |
| 包管理器 | npm（用户环境普及） |

### 11.2 依赖

```json
{
  "dependencies": {
    "axios": "^1.x",
    "axios-retry": "^4.x",
    "express": "^4.x",
    "open": "^10.x"
  }
}
```

> **不使用**：Vue、React、Naive UI、Electron、Rust、SQLite、PixiJS——这些 SPlayer 用到的重型依赖对一次性工具来说是过度工程。

### 11.3 启动脚本

```bash
npm start          # 完整流程：扫码 → 获取 → 分类 → 启动 Web 服务
npm run resume     # 跳过获取和分类，直接启动 Web 服务（已有 results.json 时）
```

### 11.4 最低 Node.js 版本

Node.js >= 18（使用原生 `fetch` 和 ES modules）

---

## 十二、验收清单

### 12.1 功能验收

- [ ] 扫码登录网易云成功
- [ ] 正确获取「我喜欢的音乐」全量列表（1000+ 首）
- [ ] 元数据缺失的歌曲正确归入「建议清理」
- [ ] LLM 分类完成，每首歌有 styles[]、scenes[]、score
- [ ] Web 界面正常渲染，4 个 Tab 可切换
- [ ] 搜索/评分筛选功能正常
- [ ] 点击歌曲可修改分类标签和评分，修改即时保存
- [ ] 「建议清理」Tab 中可捡回歌曲
- [ ] 统计总览圆环图正确显示，风格/场景切换正常
- [ ] 创建歌单成功（13 风格 + 6 场景 + 1 清理，空歌单不创建）
- [ ] 歌曲正确分配到对应歌单（软分类，一首歌可出现在多个歌单）
- [ ] 评分 ≤ 3 的歌曲不出现在分类歌单中
- [ ] 重跑功能：删除旧歌单 → 重新分类 → 创建新歌单
- [ ] 导出 JSON 功能正常

### 12.2 非功能验收

- [ ] 暗色/亮色模式跟随系统，手动切换生效
- [ ] LLM API 失败重试 3 次
- [ ] 网易云 API 限频控制正常，无风控触发
- [ ] 终端进度提示清晰
- [ ] 错误场景有友好提示

---

## 附录 A：SPlayer 参考来源

| 参考内容 | 来源文件 |
|----------|----------|
| 网易云 API 接口定义 | `src/api/playlist.ts`, `src/api/song.ts`, `src/api/user.ts`, `src/api/login.ts` |
| 请求封装与重试 | `src/utils/request.ts`（axios + axios-retry + 拦截器） |
| 主题系统 | `src/stores/setting.ts`（themeMode, CSS 变量） |
| 虚拟列表 | `src/components/List/SongList.vue`（VirtualScroll 组件） |
| 歌曲卡片 | `src/components/Card/SongCard.vue`（紧凑展示模式） |
| 工程规范 | `AGENTS.md`, `CLAUDE.md` |
| 布局结构 | `src/layout/AppLayout.vue`（侧边栏 + 内容区） |

参考仓库：`imsyy/SPlayer`（AGPL-3.0）— 一个成熟的网易云第三方播放器，API 调用模式已被大量用户验证。

---

## 附录 B：术语约定

| 术语 | 含义 |
|------|------|
| 红心歌单 | 网易云「我喜欢的音乐」，点红心收藏 |
| 风格歌单 | 按音乐流派分类的歌单 |
| 场景歌单 | 按听歌场景/情绪分类的歌单 |
| 软分类 | 一首歌可属于多个分类 |
| 建议清理 | 评分 ≤ 3 + 元数据缺失的歌汇总的歌单 |
| 重跑 | 修改配置后重新执行 LLM 分类 |
