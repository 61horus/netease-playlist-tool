/**
 * classifier 单元测试 — 使用 Node.js 内置 test runner
 *
 * 运行：node --test tests/classifier.test.js
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const { validateResult, buildSystemPrompt } = require("../src/classifier");

// ========== Guardrail 测试 ==========

describe("validateResult", () => {
  const total = 50;

  // 1. 正常数据
  it("正常 JSON — 单场景 + 中间评分", () => {
    const { valid, error } = validateResult(
      { index: 0, scenes: ["深夜·Late Night"], score: 7 },
      0,
      total
    );
    assert.strictEqual(valid, true, error);
  });

  // 2. 多场景
  it("正常 JSON — 多场景 + 满分", () => {
    const { valid } = validateResult(
      { index: 49, scenes: ["运动·Workout", "放松·Chill"], score: 10 },
      49,
      total
    );
    assert.strictEqual(valid, true);
  });

  // 3. 空场景
  it("正常 JSON — 空场景（无匹配）", () => {
    const { valid } = validateResult(
      { index: 25, scenes: [], score: 5 },
      25,
      total
    );
    assert.strictEqual(valid, true);
  });

  // 4. score 越界 — 大于 10
  it("拦截 score 越界 — 999", () => {
    const { valid, error } = validateResult(
      { index: 0, scenes: ["专注·Focus"], score: 999 },
      0,
      total
    );
    assert.strictEqual(valid, false);
    assert.ok(error.includes("score"), "错误信息应包含 'score'");
  });

  // 5. score 越界 — 小于 1
  it("拦截 score 越界 — -5", () => {
    const { valid } = validateResult(
      { index: 0, scenes: [], score: -5 },
      0,
      total
    );
    assert.strictEqual(valid, false);
  });

  // 6. score 不是整数
  it("拦截 score 非整数 — 3.5", () => {
    const { valid } = validateResult(
      { index: 0, scenes: [], score: 3.5 },
      0,
      total
    );
    assert.strictEqual(valid, false);
  });

  // 7. scenes 包含非法标签
  it("拦截不存在的场景标签", () => {
    const { valid, error } = validateResult(
      { index: 0, scenes: ["流行·Pop"], score: 5 },
      0,
      total
    );
    assert.strictEqual(valid, false);
    assert.ok(error.includes("非法场景标签"), "应提示非法标签");
  });

  // 8. scenes 不是数组
  it("拦截 scenes 非数组", () => {
    const { valid } = validateResult(
      { index: 0, scenes: "深夜·Late Night", score: 5 },
      0,
      total
    );
    assert.strictEqual(valid, false);
  });

  // 9. index 超出范围
  it("拦截 index 超出范围", () => {
    const { valid } = validateResult(
      { index: 999, scenes: [], score: 5 },
      999,
      total
    );
    assert.strictEqual(valid, false);
  });

  // 10. JSON 字段缺失
  it("拦截缺失字段 — 无 score", () => {
    const { valid } = validateResult(
      { index: 0, scenes: [] },
      0,
      total
    );
    assert.strictEqual(valid, false);
  });
});

// ========== System Prompt 测试 ==========

describe("buildSystemPrompt", () => {
  it("包含所有 6 个场景标签", () => {
    const prompt = buildSystemPrompt();
    const labels = [
      "运动·Workout",
      "驾驶/旅行·On the Road",
      "专注·Focus",
      "深夜·Late Night",
      "放松·Chill",
      "怀旧·Nostalgia",
    ];
    labels.forEach((label) => {
      assert.ok(prompt.includes(label), `Prompt 应包含 "${label}"`);
    });
  });

  it("包含 pop 参考维度说明", () => {
    const prompt = buildSystemPrompt();
    assert.ok(prompt.includes("流行度"), "Prompt 应包含流行度参考说明");
    assert.ok(prompt.includes("高流行度"), "应包含高流行度提示");
    assert.ok(prompt.includes("低流行度"), "应包含低流行度提示");
  });

  it("包含输出格式说明", () => {
    const prompt = buildSystemPrompt();
    assert.ok(prompt.includes("严格 JSON 数组"), "应要求输出 JSON");
    assert.ok(prompt.includes('"scenes"'), "应包含 scenes 字段格式");
    assert.ok(prompt.includes('"score"'), "应包含 score 字段格式");
  });
});
