# 网易云歌单整理工具

自动整理网易云「我喜欢的音乐」——场景分类 + 打分 + 创建歌单。

## 你需要什么

- Windows / macOS / Linux 电脑
- [Node.js](https://nodejs.org/) >= 18
- 网易云音乐账号
- [DeepSeek API Key](https://platform.deepseek.com/)（约 ¥0.40 跑完全量 1000 首）

## 安装

```bash
git clone <仓库地址>
cd Begin
npm install
```

## 使用

```bash
npm start
```

首次运行会：
1. 弹出二维码 → 手机网易云扫码登录
2. 拉取红心歌单全量歌曲
3. 提示输入 DeepSeek API Key
4. LLM 自动分类（1000 首约 3-4 分钟）
5. 自动打开浏览器 → 预览和调整分类结果
6. 确认后在网易云创建场景歌单

再次运行：

```bash
npm run resume   # 跳过采集和分类，直接打开 Web 界面
```

## 命令

| 命令 | 说明 |
|------|------|
| `npm start` | 完整流程 |
| `npm run resume` | 跳过采集和分类，启动 Web |
| `npm run fetch` | 仅拉取歌曲元数据 |
| `npm run classify` | 仅运行 LLM 分类 |
| `npm run serve` | 仅启动 Web 界面 |
| `npm test` | 运行单元测试 |

## 数据

所有数据存在 `data/` 目录（已加入 .gitignore）：

| 文件 | 说明 |
|------|------|
| `songs.json` | 原始歌曲元数据 |
| `results.json` | LLM 分类结果 |
| `results.summary.txt` | 音乐偏好总结 |
| `trace.jsonl` | LLM 调用日志 |
| `run.log` | 运行日志 |
| `cookie.txt` | 登录凭据（勿分享） |

## 常见问题

**扫码失败？** 删除 `data/cookie.txt` 重试。

**遇到风控？** 网易云 API 有频率限制。等待 5 分钟后重试。

**API Key 安全吗？** Key 仅在内存中保存，不写入磁盘。刷新页面后需重新输入。
