/**
 * 工具函数 — 延迟、重试、日志、时间处理
 */

const fs = require("fs");
const path = require("path");
const { RATE_LIMIT } = require("./config");

// ========== 延迟 ==========

/**
 * @param {number} ms — 毫秒
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ========== 重试（指数退避） ==========

/**
 * 对异步函数做指数退避重试。仅对可重试状态码（429/503）重试。
 *
 * @param {Function} fn — 返回 Promise 的异步函数
 * @param {object} [options]
 * @param {number} [options.retries=3] — 最大重试次数
 * @param {number} [options.base=1000] — 退避基数 ms
 * @param {number[]} [options.retryOn=[429,503]] — 可重试的 HTTP 状态码
 * @param {string} [options.label] — 日志标签
 * @returns {Promise<any>}
 */
async function retry(fn, options = {}) {
  const {
    retries = RATE_LIMIT.retries,
    base = RATE_LIMIT.retryBase,
    retryOn = RATE_LIMIT.retryOn,
    label = "",
  } = options;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const status = e?.response?.status;
      const retryable = status && retryOn.includes(status);

      if (attempt < retries && retryable) {
        const delay = base * Math.pow(3, attempt);
        log(`[重试 ${attempt + 1}/${retries}] ${label || e.message} — ${delay / 1000}s 后重试`, "warn");
        await sleep(delay);
      } else {
        throw e;
      }
    }
  }
}

// ========== 批量执行（带间隔） ==========

/**
 * 对数组逐项执行 async fn，项与项之间间隔 interval ms。
 * 单次失败不中断整体，记录错误并继续。
 *
 * @param {Array} items
 * @param {Function} fn — (item, index) => Promise
 * @param {number} [interval=500]
 * @returns {Promise<{ok: number, fail: number, errors: Error[]}>}
 */
async function batchWithInterval(items, fn, interval = RATE_LIMIT.interval) {
  let ok = 0;
  let fail = 0;
  const errors = [];

  for (let i = 0; i < items.length; i++) {
    try {
      await fn(items[i], i);
      ok++;
    } catch (e) {
      fail++;
      errors.push({ index: i, item: items[i], error: e.message });
    }
    if (i < items.length - 1) {
      await sleep(interval);
    }
  }

  return { ok, fail, errors };
}

// ========== 日志 ==========

/**
 * 带时间戳的终端日志，同时追加写入 run.log。
 *
 * @param {string} message
 * @param {'info'|'warn'|'error'} [level='info']
 */
function log(message, level = "info") {
  const ts = new Date().toISOString();
  const prefix = { info: "ℹ", warn: "⚠", error: "✖" }[level] || "·";
  const line = `${prefix} [${ts}] ${message}`;
  console.log(line);

  // 写盘（同步追加，避免异步丢失最后几行）
  try {
    const logDir = path.dirname(require("./config").PATHS.runLog);
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(require("./config").PATHS.runLog, line + "\n", "utf-8");
  } catch (e) { /* 日志写盘失败不应中断主流程 */ }
}

// ========== 时间处理 ==========

/**
 * 时间戳（毫秒）→ 年份
 * @param {number} ts — 毫秒时间戳
 * @returns {number|null}
 */
function extractYear(ts) {
  if (!ts || typeof ts !== "number" || ts <= 0) return null;
  const d = new Date(ts);
  if (isNaN(d.getTime())) return null;
  return d.getFullYear();
}

/**
 * 毫秒 → "mm:ss" 格式
 * @param {number} ms
 * @returns {string}
 */
function formatDuration(ms) {
  if (!ms || ms <= 0) return "0:00";
  const totalSec = Math.round(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

module.exports = { sleep, retry, batchWithInterval, log, extractYear, formatDuration };
