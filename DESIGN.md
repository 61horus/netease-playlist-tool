# 网易云歌单智能分类工具 — 开发设计文档

> **文档类型**：开发设计文档（Design Doc）— 唯一切入点  
> **面向读者**：AI Agent / 开发者  
> **状态**：阶段 1-3 完成（eval 待标注），阶段 4 待开始（本次需求已更新至文档）  
> **最后更新**：2026-07-02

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
10. [分阶段实施计划](#十分阶段实施计划)
11. [测试策略](#十一测试策略)
12. [工程规范](#十二工程规范)
13. [验收清单](#十三验收清单)

---

## 一、项目概述

### 1.1 背景

用户网易云音乐「我喜欢的音乐」（红心歌单）有 1000+ 首歌，是近 10 年积累。风格跨度大、太杂，按心情随机播放体验差。

### 1.2 目标

1. **按场景分类** — 自动归入 6 个预设场景歌单（LLM 完成）
2. **打分** — 1-10 分，低分（≤3）放入「建议清理」歌单
3. **信息不足保护** — 元数据缺失的歌不评分、不丢弃，放入「小众歌单」
4. **直接创建歌单** — 结果在网易云账号中创建为新歌单
5. **Web 交互界面** — 本地 Web 界面预览结果并手工调整，确认后创建

### 1.3 不做的事

- **不做风格分类**。曾计划 LLM 分类 13 种风格 → 后改为用网易云原生标签 → 最终决定放弃。保持产品简单，聚焦场景 + 打分。

---

## 二、产品定义

### 2.1 输出产物（共 8 个歌单）

#### 场景歌单（6 个）

| # | 歌单名 | 覆盖范围 |
|---|--------|----------|
| 1 | 运动·Workout | 高能量、强节奏 |
| 2 | 驾驶/旅行·On the Road | 中速、开阔感 |
| 3 | 专注·Focus | 纯器乐优先、无人声干扰 |
| 4 | 深夜·Late Night | 低 BPM、情绪化、内省 |
| 5 | 放松·Chill | 放松、舒适、周末氛围 |
| 6 | 怀旧·Nostalgia | 老歌回放、经典 |

LLM 根据歌名、艺人、专辑等元数据，将歌曲分配到 0-6 个场景标签。空数组表示该歌不属于任何预设场景。

#### 小众歌单（1 个）

| # | 歌单名 | 入选条件 |
|---|--------|----------|
| 1 | 小众·Hidden Gems | 元数据缺失（缺歌名/艺人名）无法获取完整信息，LLM 无法可靠分类 |

> 设计理由：缺信息 ≠ 品质差。冷门佳作、独立音乐人的歌不应因为信息不足被扔进「清理」。

#### 用户自定义歌单

LLM 评分作为参考，用户在评分界面中**自主决定**如何处理低分歌曲：
- **创建自定义歌单**：按分数区间筛选 → 勾选歌曲 → 创建歌单（默认名"歌单1"、"歌单2"……可编辑）
- **一键删除**：仅 ≤5 分歌曲显示删除选项，从「我喜欢的音乐」中取消红心
- **清理歌单按钮**：弹出对话框"清理 [] 分以下的歌曲"，`[]` 内为闪动数字（默认为 3，用户可编辑），确认后批量删除

详见第七章节前端界面设计。

### 2.2 分类规则

- **软分类（多标签）**：一首歌可同时属于多个场景
- **小众保护**：元数据缺失（缺歌名/艺人名）→ 直接进入「小众歌单」，不送 LLM
- **用户自主清理**：不再自动生成"建议清理"歌单。LLM 评分作为参考，用户在前端自行筛选、创建歌单、删除低分歌曲
- **空歌单不创建**：某分类下歌曲数量为 0，跳过该歌单

### 2.3 打分标准

LLM 评分是给用户的**参考信息**，不是自动决策。评分帮助用户在界面上快速定位低分/高分歌曲。

| 维度 | 说明 |
|------|------|
| 同类品质 | 在同风格/同艺人作品中是否明显弱于代表作 |
| 制作水准 | 编曲、录音质量，有无廉价 MIDI 感 |
| 收藏合理性 | 经典/热歌/场景搭配，还是"随手点完再也没听过" |
| 持久性 | 经受时间考验，还是短暂爆火后过气 |
| 艺人作品比例 | 同一歌手多首收藏中识别凑数之作 |
| 流行度(pop) | 0-100 平台流行度。高 pop 低分需谨慎，低 pop 高分可能是隐藏佳作 |

| 分数段 | 含义 | 界面行为 |
|--------|------|----------|
| 7-10 | 经典/代表作/制作精良 | 不显示删除选项 |
| 4-6 | 还行，能听，中规中矩 | 不显示删除选项（6 分）或可删除（≤5 分） |
| 1-3 | 平庸/过气/凑数/粗糙 | 可删除，可创建自定义歌单 |

---

## 三、改进优先级框架

> 来源：以软件工程课程 8 个实验为参考框架，对项目做逐项评审后提取的改进点。
> 这些不是额外负担——是让后续几十次 LLM 调试少踩坑的保障。

```
P0 (立即做)  ：git init + 最小验证脚本（验证 API 可用性）
P1 (开发中做)：Guardrail + Trace Logger（LLM 可靠性保障）
P2 (开发中做)：classifier 单元测试 + Eval Cases（质量验证）
P3 (交付前做)：README.md + 文件日志（可交付性）
P4 (可选)   ：CI + Mock Model（自动化 + 调试效率）
```

| 优先级 | 对应实验 | 组件 | 为什么重要 |
|--------|---------|------|-----------|
| 🔴 P0 | 实验 1, 4 | 最小验证脚本、git init | 验证核心依赖可用，消除"设计完 API 调不通"的全局风险 |
| 🔴 P1 | 实验 8 | Guardrail、Trace Logger | LLM 输出不确定——没有 guardrail 会被随机输出搞疯，没有 trace 不知道改 prompt 是好了还是坏了 |
| 🟡 P2 | 实验 3, 8 | 单元测试、Eval Cases | 改了 prompt 导致大面积分类错误——你根本没手段发现 |
| 🟢 P3 | 实验 7 | README、文件日志 | 面向使用者而非开发者；LLM 调用失败有迹可循 |
| ⚪ P4 | 实验 6, 8 | CI、Mock Model | 自动化跑测试；调 prompt 不消耗 API |

---

## 四、系统架构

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
| Node.js 单一进程 | 无需多进程隔离 |
| JSON 文件存储 | 一次性工具无需数据库 |
| 单一 HTML 前端 | 无构建工具、无框架依赖 |
| Express 内嵌服务 | 一个端口托管页面 + API |
| 50 首/批 LLM 调用 | 平衡 context 利用率与错误隔离 |
| 不做风格分类 | 聚焦核心价值（场景 + 打分），避免过度设计 |

---

## 五、网易云 API 层设计

### 4.1 依赖

- **网易云 API SDK**：`@neteasecloudmusicapienhanced/api`（v4.34+）
  - 仓库：`NeteaseCloudMusicApiEnhanced/api-enhanced`
- **HTTP 客户端**：`axios`

### 4.2 需要调用的接口

#### 登录模块

```
qrKey()           → GET  /login/qr/key       → 获取二维码 key
qrCreate(key)     → GET  /login/qr/create    → 生成二维码
checkQr(key)      → GET  /login/qr/check     → 轮询扫码状态
getLoginState()   → GET  /login/status       → 获取登录状态
```

**扫码流程**：
```
1. qrKey() → { unikey }
2. qrCreate(unikey) → { qrimg }
3. 终端输出二维码图片
4. 轮询 checkQr(unikey)，间隔 2s
   - 800 → 未扫码
   - 801 → 已扫码待确认
   - 802 → 已授权
   - 803 → 已过期
```

#### 用户数据模块

```
userAccount()     → GET  /user/account        → 用户信息（含 uid）
userLike(uid)     → GET  /likelist?uid={uid}  → 红心列表
userPlaylist(uid) → GET  /user/playlist       → 用户所有歌单
```

#### 歌曲模块

```
songDetail(ids)   → POST /song/detail  → 批量获取歌曲详情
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

#### 歌单模块

```
createPlaylist(name)          → GET  /playlist/create?name={name}
deletePlaylist(id)            → GET  /playlist/delete?id={id}
playlistTracks(pid, tracks)   → POST /playlist/tracks
likeList(ids, op)             → GET  /likelist?op=del&ids=... → 取消红心（删除收藏）
```

### 4.3 限频与容错

| 策略 | 参数 |
|------|------|
| 请求间隔 | 500ms |
| 重试 | 3 次指数退避（1s → 3s → 9s），仅针对 429 / 503 |
| 超时 | 单次请求 15 秒 |
| 风控 | 检测到风控响应 → 暂停 5 分钟 → 提示用户 |

### 4.4 Cookie 持久化

- 扫码成功后 Cookie 保存到 `data/cookie.txt`
- 下次启动先尝试加载已有 Cookie → 调用 `/user/account` 验证有效性
- 有效则跳过登录，过期则重新扫码

### 4.5 请求封装设计

参考 SPlayer `src/utils/request.ts` 的成熟模式：

```javascript
const client = axios.create({
  baseURL: 'http://localhost:3000',
  timeout: 15000,
});

axiosRetry(client, { retries: 3 });

// 请求拦截器：自动附加 Cookie
client.interceptors.request.use((config) => {
  if (cookie) {
    config.params = { ...config.params, cookie, timestamp: Date.now() };
  }
  return config;
});

// 响应拦截器：超时/网络错误静默处理
client.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.code === 'ECONNABORTED' || error.message.includes('timeout')) {
      return Promise.resolve({ data: null });
    }
    return Promise.reject(error);
  }
);
```

### 4.6 API 调用量估算

| 操作 | 调用次数 | 备注 |
|------|---------|------|
| 获取红心列表 | 1 次 | `/likelist` 返回全部 ID |
| 获取歌曲详情 | 1-3 次 | `/song/detail` 支持批量，500 首/批 |
| 获取用户歌单 | 1 次 | 用于重跑时查找旧分类歌单 |
| 创建歌单 | 最多 8 次 | 空分类跳过 |
| 添加歌曲 | 最多 8 次 | 每个歌单一次批量添加 |
| 删除旧歌单 | 最多 8 次 | 仅重跑时触发 |
| **合计** | **约 25-40 次** | |

---

## 六、LLM 分类层设计

### 5.1 模型

| 选项 | 结论 |
|------|------|
| 首选 | **DeepSeek V3**（用户自有 API Key） |
| 架构 | **Provider-agnostic**（抽象接口，可替换） |

### 5.2 LLM 职责

**只做两件事**：
1. **场景分类**：从 6 个场景标签中选择（可多选，可空）
2. **打分**：整数 1-10

**不做**：风格分类（已从产品中移除）

### 5.3 输入与输出

#### 输入（每首歌）

```
歌名 / 艺人 / 专辑名 / 时长(秒) / 发行年份 / 流行度(0-100)
```

> `pop`（平台流行度）作为客观参考数据：高流行度的歌如果 LLM 想打低分需要更谨慎；低流行度可能是冷门佳作。

#### 输出（每首歌）

```json
{
  "index": 0,
  "scenes": ["深夜·Late Night", "放松·Chill"],
  "score": 7
}
```

- `scenes`：从 6 个场景标签中选择，可多选，`[]` 表示无匹配
- `score`：整数 1-10

### 5.4 批量策略

| 参数 | 值 |
|------|-----|
| 每批歌曲数 | 50 首 |
| 总批数（1000 首） | ~20 批 |
| 单批 input tokens | ~5000 |
| 单批 output tokens | ~1500 |
| 总 tokens | ~130K |
| 估算成本 | ~¥0.39 |

### 5.5 System Prompt 结构

```
System:
你是一个资深音乐评论家。根据给定的歌曲信息，完成以下任务：

1. 从以下 6 个场景标签中选择合适的（可多选，[] 表示都不匹配）：
   - 运动·Workout：高能量、强节奏
   - 驾驶/旅行·On the Road：中速、开阔感
   - 专注·Focus：纯器乐优先、无人声干扰
   - 深夜·Late Night：低 BPM、情绪化、内省
   - 放松·Chill：放松、舒适、周末氛围
   - 怀旧·Nostalgia：老歌回放、经典

2. 对歌曲打分（1-10 整数），评判标准：
   - 7-10: 经典/代表作/制作精良/有明确收藏价值
   - 4-6: 还行，能听，中规中矩
   - 1-3: 平庸/过气网红歌/同艺人凑数之作/制作粗糙
   评分参考维度：同类品质、制作水准、收藏合理性、持久性、艺人作品比例

返回严格 JSON 数组格式，不做任何额外说明。

User:
[50 首歌数据，每行: index | 歌名 | 艺人 | 专辑 | 时长 | 年份]
```

### 5.6 Guardrail（输出校验）🔴 P1 必须

> 没有 guardrail，LLM 的随机输出会让你疯掉——score=999、标签名拼错、JSON 损坏，这些不是"可能发生"，是"一定会发生"。

每批 LLM 返回后立即执行：

```js
function validateResult(item, index, totalSongs) {
  // index 范围正确
  // score ∈ {1..10}
  // scenes[] ⊆ 6 个合法值
  // JSON 可解析
  // 不合法 → 标记该首为"分类失败"
}
```

### 5.7 Trace Logger（调用日志）🔴 P1 必须

> 没有 trace，你改了 prompt 后根本不知道效果是变好了还是变坏了。每次调用的 token 消耗、耗时、重试次数，全有迹可循。

每次 API 调用后记录一行到 `data/trace.jsonl`：

```json
{"batch":3, "timestamp":"...", "model":"deepseek-v3", "input_tokens":5200,
 "output_tokens":1480, "duration_ms":3200, "retries":0, "parsed_ok":true}
```

### 5.8 Eval（评估集）🟡 P2 重要

> 没有标准答案，你调 prompt 就是在盲调。每次改完跑一遍 eval，看数字，才知道是改好了还是改坏了。

- 人工标注 20-30 首熟悉的歌（scenes + score）作为 ground truth
- 存为 `data/eval.json`
- 每次改 prompt 后跑 `node src/eval.js` → 输出场景准确率 + 评分平均误差
- 建议：eval 结果写进 CHANGELOG，形成 prompt 优化的历史记录

### 5.9 Provider 接口抽象

```javascript
class BaseProvider {
  async classify(songs) { throw new Error('Not implemented'); }
}

class DeepSeekProvider extends BaseProvider {
  constructor(apiKey) { ... }
  async classify(songs) { /* 分批、构建 prompt、调 API、解析 */ }
}
```

### 5.10 API Key 输入

- 在 Web 界面中填写（`/api/config` POST）
- 仅保存在前端内存中，不写入磁盘
- 页面刷新后需重新填写

### 5.11 MockProvider（调试用）🟢 P4 可选

> 开发和调试 prompt 时不应消耗 API 费用。

```javascript
class MockProvider extends BaseProvider {
  async classify(songs) {
    // 返回固定、合法的输出，用于开发阶段测试前端和服务端
    return songs.map((s, i) => ({
      index: i,
      scenes: ["深夜·Late Night"],
      score: 7
    }));
  }
}
```

开发时用 MockProvider，确认 prompt 和前端逻辑无误后再切回 DeepSeekProvider。

---

## 七、前端界面设计

### 6.1 技术方案

| 项 | 决策 |
|----|------|
| 文件 | 单一 `public/index.html`，内联 CSS + JS |
| 框架 | 无框架，原生 JavaScript |
| 样式 | 手写 CSS，CSS 变量驱动主题 |
| 图标 | Emoji |
| 依赖 | 零外部前端依赖 |

### 6.2 视觉风格

**网易云原生感**：

- 背景：深色（`#1a1a1a`）
- 强调色：网易红 `#C62F2F`
- 字体：`-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
- 暗色模式：默认 `prefers-color-scheme`，提供手动切换按钮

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
```

### 6.3 页面结构

#### 导航栏

```
┌─────────────────────────────────────────────────────────┐
│  🎵 网易云歌单整理工具                      [◑ 暗色模式]  │
│─────────────────────────────────────────────────────────│
│  [场景分类] [小众歌单(N)] [📊 统计总览] [⚙ 评分操作]    │
└─────────────────────────────────────────────────────────┘
```

4 个 Tab，默认选中「场景分类」。

#### 评分操作 Tab（新增）

替代原来的"建议清理"Tab。用户在此界面自主筛选、创建歌单、删除歌曲。

```
┌──────────────────────────────────────────────────────────┐
│  评分筛选: [全部 ▾]  [○1-3] [○4-5] [○6-7] [○8-10]       │
│                                                          │
│  搜索: [🔍 歌名或艺人...]              [☐ 全选]          │
│──────────────────────────────────────────────────────────│
│  ☐ 王妃 — 萧敬腾                             ⭐9        │
│  ☐ 某低分歌 — 某艺人                         ⭐2        │
│  ☐ ...                                                  │
│──────────────────────────────────────────────────────────│
│  已选 3 首                                              │
│  [🎵 创建歌单: 歌单1__________] [🗑 删除选中歌曲]         │
│  [🧹 清理歌单]                                          │
└──────────────────────────────────────────────────────────┘
```

**评分筛选**：单选按钮组，点击切换分数区间，歌曲列表即时过滤。

**歌曲列表**（紧凑模式）：
- 每行前有 ☐ 勾选框
- 格式：`☐ 歌名 — 艺人  ⭐评分`
- ≤5 分歌曲显示 ☐ 勾选框 + 🗑 删除图标
- ≥6 分歌曲**不显示** ☐ 和删除图标（锁定保护）

**底部操作栏**：

| 按钮 | 行为 |
|------|------|
| `[🎵 创建歌单]` | 勾选歌曲 → 输入歌单名（默认"歌单1"）→ 调用 API 创建歌单并添加歌曲。计数器自增（歌单2、歌单3……） |
| `[🗑 删除选中歌曲]` | 仅对 ≤5 分歌曲可用，从「我喜欢的音乐」取消红心。需二次确认弹窗 |
| `[🧹 清理歌单]` | 弹出对话框：**"清理 [3] 分以下的歌曲"**，`[3]` 内数字闪烁（光标动画），默认为 3，用户可编辑为 1-5 任意整数。确认后批量删除 ≤N 分的所有歌曲 |

**交互约束**：
- ≥6 分歌曲：不可勾选、不可删除。列表中以灰色淡化 ☐ 表示锁定
- ≤5 分歌曲：可勾选用于创建歌单，可单独删除，可被「清理歌单」批量删除
- 「清理歌单」对话框中的数字默认为 3，范围 1-5

**歌单命名规则**：
- 首次创建默认名"歌单1"，第二次"歌单2"……计数器基于本次会话，刷新重置
- 用户可手动编辑为任意名称
- 调用 `/playlist/create` 创建空歌单 → 调用 `/playlist/tracks` 添加歌曲

#### 场景分类 Tab 布局（三栏）

```
┌──────────────┬────────────────────────────┬──────────────┐
│  场景侧边栏    │        歌曲列表               │   歌曲详情    │
│  (约 200px)  │                            │   (约 280px) │
│              │  [🔍 搜索...] [评分: 全部▾]  │              │
│ 运动      45 │ ────────────────────────── │ 歌名: 七里香  │
│ 驾驶/旅行 23 │ 七里香 - 周杰伦      ⭐9   │ 艺人: 周杰伦 │
│ 专注      67 │ Bohemian... - Queen  ⭐10  │ 专辑: 七里香 │
│ 深夜      89 │ 某首低分歌 - 某艺人  ⭐2   │ 时长: 4:59  │
│ 放松     120 │ ...                        │ 年份: 2004  │
│ 怀旧      34 │                            │              │
│              │                            │ 场景标签:     │
│              │                            │ [✓] 深夜     │
│              │                            │ [ ] 放松     │
│              │                            │ ...          │
│              │                            │              │
│              │                            │ 评分: [9 ▾]  │
└──────────────┴────────────────────────────┴──────────────┘
```

#### 小众歌单 / 建议清理 Tab（两栏）

与场景 Tab 相同但不显示侧边栏。直接显示歌曲列表 + 详情面板。

- **小众歌单**：详情面板中可为歌曲补充分类（用户自行判断场景）→ 勾选场景后从「小众」中移除
- **建议清理**：详情面板中可调整评分或「捡回」到正常分类

#### 统计总览 Tab

```
┌─────────────────────────────────────────────────────┐
│                                                     │
│       ┌──────────────┐         运动・Workout ──  45 首│
│      ╱    42.3%      ╲       驾驶/旅行 ────  23 首  │
│     ╱   (圆环图)     ╲       专注·Focus ────  67 首  │
│    │   场景分布       │       深夜·Late Night──  89 首│
│     ╲               ╱       放松·Chill ──── 120 首  │
│      ╲             ╱       怀旧·Nostalgia ──  34 首 │
│       └──────────────┘                               │
│                                                     │
│   总计: 922 首（小众 N 首 + 清理 N 首）               │
│                                                     │
│   ─────────────────────────────────────────────    │
│   评分分布: ⭐7-10  620 首  ██████████████████░  62% │
│            ⭐4-6   232 首  ████████░░░░░░░░░░  23% │
│            ⭐1-3    70 首  ████░░░░░░░░░░░░░░   7% │
│            ⭐小众    N 首                         N% │
└─────────────────────────────────────────────────────┘
```

圆环图用 Canvas API 绘制。6 种颜色对应 6 个场景。

### 6.4 交互设计

- **场景侧边栏**：点击场景 → 歌曲列表过滤为该场景下的歌
- **歌曲列表**：紧凑模式（歌名 - 艺人 ⭐评分），一行一首
- **搜索**：即时过滤，本地前端过滤
- **评分筛选**：全部 / ⭐7-10 / ⭐4-6 / ⭐1-3
- **详情面板**：场景 checkbox 切换，评分下拉调整，即时 POST 保存
- **底部操作栏**：`[重新运行分类]` `[导出 JSON]` `[🎵 创建歌单到网易云]`

### 6.5 数据交互

```
GET  /api/results          → 加载分类结果
POST /api/save             → 保存单首修改 { songId, changes }
POST /api/create-playlists → 触发歌单创建
GET  /api/stats            → 统计数据
GET  /api/config           → 获取配置
POST /api/config           → 更新配置（含 LLM API Key）
POST /api/reclassify       → 重新运行 LLM 分类
```

---

## 八、Express 服务端设计

### 7.1 技术选型

| 项 | 选择 |
|----|------|
| 框架 | Express |
| 端口 | `localhost:3000`（或自动寻找可用端口） |
| 启动时机 | Phase 2 完成后自动启动 |
| 浏览器打开 | 使用 `open` 包 |

### 7.2 API 路由

| 路由 | 方法 | 说明 |
|------|------|------|
| `/` | GET | 返回 `public/index.html` |
| `/api/results` | GET | 完整分类结果 |
| `/api/save` | POST | 保存单首修改 `{ songId, changes }` |
| `/api/create-playlists` | POST | 创建歌单（场景 + 小众 + 用户自定义） |
| `/api/delete-songs` | POST | 从「我喜欢的音乐」取消红心 `{ songIds: number[] }` |
| `/api/stats` | GET | 统计数据 |
| `/api/config` | GET | 获取配置（隐藏 API Key） |
| `/api/config` | POST | 更新配置 |
| `/api/reclassify` | POST | 重新运行 LLM 分类 |

### 7.3 create-playlists 逻辑

```
1. 读取 results.json
2. 获取用户现有歌单列表（userPlaylist）
3. 查找并删除旧分类歌单（按歌单名精确匹配）
4. 遍历 6 个场景标签 → 有歌曲的创建歌单
5. inNiche 歌曲 → 创建「小众·Hidden Gems」
6. 用户自定义歌单 → 按用户在前端创建的列表逐个创建 + 添加歌曲
7. 逐个创建（间隔 500ms）→ 逐个添加歌曲（间隔 500ms）
8. 返回创建结果摘要
```

---

## 九、数据模型设计

### 8.1 songs.json（原始歌曲元数据）

```json
[
  {
    "id": 123456,
    "name": "七里香",
    "artist": "周杰伦",
    "album": "七里香",
    "duration": 299,
    "year": 2004,
    "pop": 95,
    "tags": { "display": [...], "entertainment": null, "award": null, "mark": [...], "tagPic": null }
  }
]
```

| 字段 | 类型 | 来源 | 说明 |
|------|------|------|------|
| `id` | number | 网易云 | 歌曲唯一标识 |
| `name` | string | 网易云 | 歌名（底线字段） |
| `artist` | string | 网易云 | 艺人名（底线字段） |
| `album` | string | 网易云 | 专辑名 |
| `duration` | number | 网易云 | 时长（秒） |
| `year` | number | 网易云 | 发行年份 |
| `pop` | number | 网易云 | 平台流行度 0-100（客观参考，不参与分类逻辑） |
| `tags` | object | 网易云 | 原生标签（仅供参考展示） |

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
    "pop": 95,
    "scenes": ["深夜·Late Night"],
    "score": 9,
    "inNiche": false
  }
]
```

| 字段 | 类型 | 来源 | 说明 |
|------|------|------|------|
| `id` | number | 网易云 | 歌曲 ID |
| `name` | string | 网易云 | 歌名（底线字段） |
| `artist` | string | 网易云 | 艺人名（底线字段） |
| `album` | string | 网易云 | 专辑名 |
| `duration` | number | 网易云 | 时长（秒） |
| `year` | number | 网易云 | 发行年份 |
| `pop` | number | 网易云 | 平台流行度 0-100 |
| `scenes` | string[] | LLM / 用户修改 | 场景标签，空数组 = 无匹配 |
| `score` | number | LLM / 用户修改 | 1-10，元数据缺失时标记为 `-1` |
| `inNiche` | boolean | 系统判定 | 缺 name 或 artist → true |

> **移除字段**：`inCleanup`。不再自动判定清理——用户在前端根据评分自主决定。

### 8.3 eval.json（人工标注标准答案）

```json
[
  {
    "id": 123456,
    "name": "七里香",
    "artist": "周杰伦",
    "scenes_expected": ["深夜·Late Night"],
    "score_expected": 9
  }
]
```

---

## 十、文件结构与模块划分

```
D:\Create\Begin\
├── src/
│   ├── index.js            # 主入口：流程编排（Phase 1 → 2 → 3）
│   ├── config.js           # 配置常量（歌单定义、API 端点、阈值）
│   ├── netease.js          # 网易云 API 封装
│   │                       #   - login()、getLikedSongs()、getSongDetail()
│   │                       #   - createPlaylist()、deletePlaylist()、addTracks()
│   │                       #   - getUserPlaylists()
│   ├── classifier.js       # LLM 分类模块
│   │                       #   - BaseProvider 抽象类
│   │                       #   - DeepSeekProvider 实现
│   │                       #   - validateResult() guardrail
│   │                       #   - traceLogger
│   ├── server.js           # Express 本地服务器 + API 路由
│   ├── eval.js             # Eval 评估脚本（跑 eval cases 算准确率）
│   └── utils.js            # 工具函数（延迟、重试、日志、时间戳转换）
├── public/
│   └── index.html          # 前端单页面（内联 CSS + JS）
├── data/                   # 运行时生成，.gitignore
│   ├── cookie.txt          # 登录凭据（持久化免重复登录）
│   ├── songs.json          # 原始歌曲元数据
│   ├── results.json        # LLM 分类结果
│   ├── eval.json           # 人工标注标准答案
│   ├── trace.jsonl         # LLM 调用全量日志
│   └── run.log             # 运行日志（文件日志写盘）
├── tests/
│   └── classifier.test.js  # classifier 单元测试
├── .github/
│   └── workflows/
│       └── test.yml        # CI 配置（可选）
├── .gitignore
├── package.json
├── README.md               # 用户手册（面向使用者）
├── CHANGELOG.md             # 版本变更记录
├── DESIGN.md               # 本文档（唯一切入点）
└── REQUIREMENTS.md         # 历史需求文档（已被 DESIGN.md 替代）
```

### 模块依赖关系

```
index.js
  ├── config.js          （无依赖）
  ├── utils.js           （无依赖）
  ├── netease.js         （依赖 config.js, utils.js）
  ├── classifier.js      （依赖 config.js, utils.js）
  └── server.js          （依赖 config.js, netease.js）
```

---

## 十一、分阶段实施计划

> **原则**：每阶段产出可运行、可验证的成果。前一阶段验证通过后再进入下一阶段。  
> **参考**：软件工程实验 1-8 的渐进式构建思路。

```
阶段 1 (验证) → 阶段 2 (API层) → 阶段 3 (LLM+测试) → 阶段 4 (前后端) → 阶段 5 (串联) → 阶段 6 (CI)
  ✅已完成        ✅已完成          ✅已完成（eval待填）  ~300+1500行        ~150行           可选
```

### 阶段 1：验证核心依赖可行性 ✅ — P0

**验证时间**：2026-07-02  
**验证结果**：9/9 全部通过  
**验证脚本**：`test-phase1.js`（单脚本跑完全量，后续阶段可删除）

| 项目 | 状态 | 数据 |
|------|------|------|
| 登录 + Cookie 持久化 | ✅ | uid: 17685590173 |
| 红心列表 | ✅ | 1381 首 |
| 歌曲详情 | ✅ | 40+ 字段，含 displayTags/entertainmentTags/awardTags/markTags/tagPicList |
| 创建歌单 | ✅ | 测试歌单 id: 18112026385 |
| 添加歌曲到歌单 | ✅ | 5 首批量添加 |
| 用户歌单列表 | ✅ | 可查找到测试歌单 |
| 删除歌单 | ✅ | 测试歌单已清理 |
| 标签字段 | ✅ | 发现 5 个标签相关字段 |
| 歌曲字段结构 | ✅ | 完整字段列表已记录 |

**关键发现**：`/song/detail` 返回的歌曲包含 `displayTags`、`entertainmentTags`、`awardTags`、`markTags`、`tagPicList` 五个标签相关字段——这比预期丰富得多。

---

### 阶段 2：网易云 API 完整封装 ✅

**完成时间**：2026-07-02  
**验证数据**：1381 首全部获取，元数据完整率 100%，`data/songs.json` 255 KB

**产出物**：
- `src/config.js` — 配置常量（API 端点、限频参数、场景标签、文件路径）
- `src/utils.js` — sleep / retry 指数退避 / batchWithInterval / log 写盘 / extractYear / formatDuration
- `src/netease.js` — NeteaseAPI 类：启动服务、扫码登录、全量歌曲获取、歌单 CRUD
- `src/phase2-fetch.js` — 阶段入口
- `data/songs.json` — 1381 首歌曲完整元数据
- `package.json` — 新增 `npm run fetch`
- `data/run.log` — 完整运行日志（log 函数自动写盘）

**验证标准**：
- [x] 全量红心歌曲获取成功（1381 首）
- [x] 所有歌曲详情提取完成
- [x] `data/songs.json` 写入 255 KB
- [x] 中途失败有重试 + 指数退避
- [x] 终端进度提示清晰

---

### 阶段 3：LLM 分类 + Guardrail + Eval 🔴 P1 + 🟡 P2

**产出物**：`src/classifier.js`、`data/eval.json`、`data/trace.jsonl`、`data/results.json`、`tests/classifier.test.js`

**要做什么**：
1. `BaseProvider` + `DeepSeekProvider`
2. System Prompt（只分类场景 + 打分）
3. Guardrail：校验每批 LLM 返回
4. Trace Logger：每次调用记录 `data/trace.jsonl`
5. Eval：20-30 首人工标注 → `eval.js` 算准确率
6. Mock 测试：正常 JSON / 非法 JSON / score 越界 / 数量不匹配 / 空输入

**验证标准**：
- [ ] 跑完全量 LLM 分类
- [ ] `data/trace.jsonl` 有完整记录
- [ ] guardrail 拦截非法输出
- [ ] `data/eval.json` 标注完成 + eval 报告
- [ ] `npm test` 通过（≥ 6 个测试用例）

---

### 阶段 4：Web 界面 + Express 后端

**产出物**：`src/server.js`、`public/index.html`

**要做什么**：
1. server.js：7 个 API 路由
2. index.html：4 个 Tab（场景分类 / 小众歌单 / 建议清理 / 统计总览）
3. 三栏 / 两栏布局，搜索 + 筛选
4. Canvas 圆环图（场景分布）
5. 暗色/亮色主题切换
6. 场景标签和评分可修改，即时保存

**验证标准**：
- [ ] 浏览器访问 `localhost:3000`
- [ ] 4 个 Tab 切换正常
- [ ] 搜索/筛选功能正常
- [ ] 修改场景/评分 → 即时保存 → 刷新不丢失
- [ ] 统计圆环图正确
- [ ] 暗色/亮色切换正常

---

### 阶段 5：流程串联 + 端到端 🟢 P3

**产出物**：`src/index.js`、`README.md`、`CHANGELOG.md`、`data/run.log`

**要做什么**：
1. `src/index.js`：完整流程编排
2. `npm start` 跑通全流程
3. `npm run resume` 跳过采集和分类，直接启动 Web
4. **文件日志写盘**：`data/run.log`（LLM 调用失败、哪个批次出错，全有迹可循）
5. **README.md**：安装步骤、如何使用、需要什么 API Key、遇到风控怎么办——**面向使用者，不是开发者**
6. **CHANGELOG.md**：版本记录

**验证标准**：
- [ ] `npm start` 从头跑到 Web 界面弹出
- [ ] 点击「创建歌单」→ 网易云 App 中出现新歌单
- [ ] 歌单中歌曲分配正确
- [ ] `npm run resume` 正常工作

---

### 阶段 6：CI + 测试补强（可选）⚪ P4

**产出物**：`.github/workflows/test.yml`、补充测试用例

**验证标准**：
- [ ] GitHub Actions 绿灯（push/PR 自动 `npm ci → npm test`）
- [ ] 核心逻辑测试覆盖率 ≥ 80%
- [ ] MockProvider 可用于调 prompt 不消耗 API

---

## 十二、测试策略

> 对应评估 P2：核心模块必须有测试。LLM 输出不确定性是最大风险源——没有测试，改了 prompt 导致大面积分类错误你根本没手段发现。

### 测试范围

| 模块 | 优先级 | 测什么 | 方式 |
|------|--------|--------|------|
| `classifier.js` | 🔴 必须 | JSON 解析鲁棒性、guardrail 拦截能力 | Mock DeepSeek HTTP |
| `utils.js` | 🟡 重要 | `retry()` 退避逻辑、`extractYear()` 边界值 | 纯函数，直接测 |
| `netease.js` | 🟢 可暂缓 | Cookie 失效重登、API 重试 | Mock axios |
| `server.js` | 🟢 可暂缓 | 路由响应 | 暂时不测（粘合层） |

### classifier 测试用例（至少 6 个）

```javascript
// 1. 正常 JSON 解析
// 2. LLM 返回非法 JSON（缺少括号、字段名拼错）
// 3. score 超出范围（999、-5、字符串）
// 4. scenes 包含不在 6 个合法值中的标签
// 5. 返回数组长度与输入不一致
// 6. 空输入（空数组）
```

### Eval（人工标注标准答案）

- 在网易云找 **20-30 首**非常熟悉的歌，人工标注 scenes 和 score
- 存为 `data/eval.json`
- 每次改 prompt 后跑 `node src/eval.js` → 输出场景准确率 + 评分平均误差
- 对比数值知道 prompt 是改好了还是改坏了

### 运行命令

```bash
npm test                   # 运行全部单元测试
node src/eval.js           # 跑 eval，输出准确率报告
```

---

## 十三、工程规范

| 规范 | 要求 |
|------|------|
| 注释语言 | **中文** |
| 代码风格 | Prettier：双引号、尾逗号、2 空格缩进、100 字符宽 |
| Lint | ESLint，零警告 |
| 包管理器 | npm |
| 最低 Node.js | >= 18 |

### 依赖

```json
{
  "dependencies": {
    "@neteasecloudmusicapienhanced/api": "^4.36.1",
    "axios": "^1.7",
    "express": "^4.21",
    "open": "^10.2"
  },
  "devDependencies": {
    "jest": "^30"
  }
}
```

### 启动脚本

```bash
npm start          # 完整流程：扫码 → 获取 → 分类 → 启动 Web
npm run resume     # 跳过获取和分类，直接启动 Web
npm test           # 运行单元测试
```

---

## 十四、验收清单

### 功能验收

- [ ] 扫码登录网易云成功 + Cookie 持久化
- [ ] 正确获取「我喜欢的音乐」全量列表
- [ ] 元数据缺失的歌曲 → 「小众歌单」
- [ ] LLM 分类完成，每首歌有 scenes[]、score
- [ ] Web 界面 4 个 Tab 可切换
- [ ] 搜索/评分筛选功能正常
- [ ] 修改场景标签和评分即时保存
- [ ] 小众歌单 / 建议清理 Tab 中可捡回歌曲
- [ ] 统计圆环图正确显示
- [ ] 创建歌单成功（6 场景 + 1 小众 + 1 清理）
- [ ] 软分类正确（一首歌可出现在多个场景）
- [ ] score ≤ 3 且 info 完整的歌曲进入「建议清理」
- [ ] inNiche 和 inCleanup 互斥
- [ ] 重跑功能：删除旧歌单 → 重新分类 → 创建新歌单
- [ ] 导出 JSON 功能正常

### 非功能验收

- [ ] 暗色/亮色模式正常
- [ ] LLM API 失败重试 3 次
- [ ] Guardrail 拦截非法输出
- [ ] Eval 报告可复现
- [ ] 网易云 API 限频控制正常
- [ ] 终端进度提示清晰
- [ ] 错误场景有友好提示

---

## 附录 A：术语约定

| 术语 | 含义 |
|------|------|
| 红心歌单 | 网易云「我喜欢的音乐」，点红心收藏 |
| 场景歌单 | 按听歌场景/情绪分类的歌单（LLM 分类） |
| 小众歌单 | 元数据缺失、LLM 无法可靠分类的歌汇总 |
| 建议清理 | 评分 ≤ 3 的歌汇总 |
| 软分类 | 一首歌可属于多个分类 |
| 重跑 | 修改配置后重新执行 LLM 分类流程 |

## 附录 B：设计变更历史

| 日期 | 变更 | 原因 |
|------|------|------|
| 2026-06-11 | 初始设计：LLM 做风格 + 场景 + 打分，13+6+1=20 歌单 | 需求确认 |
| 2026-06-28 | 风格分类改用网易云原生标签 | 用户验证标签基本准确 |
| 2026-06-28 | 新增「小众歌单」 | 缺信息 ≠ 品质差 |
| 2026-07-02 | **完全放弃风格分类**，歌单精简为 6+1+1=8 个 | 聚焦核心价值，避免过度设计 |
| 2026-07-02 | LLM 职责收敛为：只做场景分类 + 打分 | 风格不再由 LLM 处理 |
| 2026-07-02 | **取消「建议清理」歌单**，改为用户在前端自主操作 | 用户应自主决定清理，LLM 评分作为参考 |
| 2026-07-02 | 新增评分操作 Tab：自定义歌单创建、一键删除（≤5 分）、清理歌单按钮 | 用户需求 |
| 2026-07-02 | 新增 API 端点 `/api/delete-songs` 和网易云 `/likelist?op=del` | 支持取消红心 |
| 2026-07-02 | LLM 输入新增 `pop`（流行度）维度 | 用户建议，作为客观参考锚点 |

## 附录 C：SPlayer 参考来源

本项目网易云 API 层设计借鉴了 SPlayer（`imsyy/SPlayer`，AGPL-3.0）的成熟调用模式。SPlayer 是一个已被大量用户验证的网易云第三方播放器。

| 参考内容 | SPlayer 来源文件 |
|----------|-----------------|
| 网易云 API 接口定义 | `src/api/playlist.ts`、`src/api/song.ts`、`src/api/user.ts`、`src/api/login.ts` |
| 请求封装与重试 | `src/utils/request.ts`（axios + axios-retry + 拦截器） |
| 主题系统 | `src/stores/setting.ts`（themeMode、CSS 变量） |
| 虚拟列表 | `src/components/List/SongList.vue`（VirtualScroll 组件） |
| 歌曲卡片 | `src/components/Card/SongCard.vue`（紧凑展示模式） |
| 工程规范 | `AGENTS.md`、`CLAUDE.md` |
| 布局结构 | `src/layout/AppLayout.vue`（侧边栏 + 内容区） |

参考仓库：`imsyy/SPlayer` — 本项目 API 调用方案同样使用 `@neteasecloudmusicapienhanced/api`，请求封装模式（axios 拦截器自动附加 Cookie、响应拦截器静默处理超时）直接借鉴了 SPlayer 的 `src/utils/request.ts`。

## 附录 D：软件工程实验评审来源

本设计文档第三、十二、十三章节和分阶段实施计划中内嵌的改进优先级框架（P0-P4），源自 2026-06-28 历史会话中以南昌航空大学软件工程课程 8 个实验大纲为参考框架对项目做的逐项评审。8 个实验分别覆盖：快速原型、模块化设计、质量保证、版本控制、需求工程、CI/CD、软件维护、AI Harness。评审发现的核心缺口（Guardrail/Trace/Eval/测试/README/文件日志）已作为必须项写入本设计文档。
