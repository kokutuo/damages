/**
 * 阶段 A：LPR±BP 加点利率方式单元测试（node:test，零第三方依赖）。
 * 运行：npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RATE_MODE,
  resolveEffectiveRate,
  validateRateMode,
  validateFormData,
  buildSegments,
  buildRepaymentRateSchedule,
  reconcileInterest,
} from "../src/engine/index.js";

// 合成报价（日期倒序），不依赖内置 lpr.json 条数
const LPR = [
  { date: "2024-06-01", oneY: "4.20", fiveY: "4.80" },
  { date: "2024-03-01", oneY: "4.00", fiveY: "4.50" },
  { date: "2024-01-01", oneY: "3.50", fiveY: "4.00" },
];

const EPS = 1e-9;
const approx = (a, b) => Math.abs(a - b) < EPS;

const baseParams = {
  lprArr: LPR,
  total: 10000,
  startDate: "2024-01-01",
  endDate: "2024-02-29",
  rate: 1,
  lprY: "oneY",
};

test("resolveEffectiveRate：倍率模式 = 报价×倍率", () => {
  assert.equal(
    resolveEffectiveRate({ lpr: "3.5", rateMode: RATE_MODE.MULTIPLIER, multiplier: 1.5 }),
    5.25
  );
});

test("resolveEffectiveRate：加点模式 = 报价 + BP/100，支持正/负/零", () => {
  assert.equal(
    resolveEffectiveRate({ lpr: "3.5", rateMode: RATE_MODE.SPREAD, spreadBp: 50 }),
    4.0
  );
  assert.equal(
    resolveEffectiveRate({ lpr: "3.5", rateMode: RATE_MODE.SPREAD, spreadBp: -50 }),
    3.0
  );
  assert.equal(
    resolveEffectiveRate({ lpr: "3.5", rateMode: RATE_MODE.SPREAD, spreadBp: 0 }),
    3.5
  );
});

test("validateRateMode：非法模式与非法 BP 被拦截", () => {
  assert.equal(validateRateMode({ rateMode: "weird" }).valid, false);
  assert.equal(validateRateMode({ rateMode: RATE_MODE.SPREAD, spreadBp: "x" }).valid, false);
  const ok = validateRateMode({ rateMode: RATE_MODE.SPREAD, spreadBp: -25 });
  assert.equal(ok.valid, true);
  assert.equal(ok.spreadBp, -25);
});

test("validateFormData：spread 模式不要求倍率，改校验 BP", () => {
  const spreadForm = {
    total: 10000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
    rate: null,
    options: { rateMode: RATE_MODE.SPREAD, spreadBp: 50 },
  };
  assert.equal(validateFormData(spreadForm).valid, true);

  const badBp = { ...spreadForm, options: { rateMode: RATE_MODE.SPREAD, spreadBp: "" } };
  assert.equal(validateFormData(badBp).valid, false);

  // 倍率模式维持历史校验：倍率缺失仍失败
  const multForm = { ...spreadForm, rate: null, options: { rateMode: RATE_MODE.MULTIPLIER } };
  assert.equal(validateFormData(multForm).valid, false);
});

test("spread +50BP 单段手算：执行利率 4.00%，60 天利息≈65.75", () => {
  const res = buildSegments({
    ...baseParams,
    options: { rateMode: RATE_MODE.SPREAD, spreadBp: 50 },
  });
  assert.equal(res.ok, true);
  // 2024 闰年，含截止日：1/1→2/29 共 60 天，区间内无调息为单段
  assert.equal(res.segments.length, 1);
  assert.equal(res.segments[0].days, 60);
  assert.equal(res.segments[0].effectiveRate, 4.0);
  const expected = (10000 * 60 * 4.0) / 365 / 100;
  assert.ok(approx(res.trace.totalInterest, expected), `期望 ${expected}`);
  assert.ok(approx(Number(res.trace.totalInterest.toFixed(2)), 65.75));
  // 算式保持纯乘除可被反向核对求值；加点派生说明独立存放
  assert.match(res.trace.segments[0].formula, /10000 × 60 × 4 \/ 365 \/ 100/);
  assert.equal(res.trace.segments[0].rateDerivation, "3.50 + 50/100");
});

test("spread -50BP 单段手算：执行利率 3.00%", () => {
  const res = buildSegments({
    ...baseParams,
    options: { rateMode: RATE_MODE.SPREAD, spreadBp: -50 },
  });
  assert.equal(res.segments[0].effectiveRate, 3.0);
  const expected = (10000 * 60 * 3.0) / 365 / 100;
  assert.ok(approx(res.trace.totalInterest, expected));
  assert.ok(approx(Number(res.trace.totalInterest.toFixed(2)), 49.32));
  assert.match(res.trace.segments[0].formula, /10000 × 60 × 3 \/ 365 \/ 100/);
  assert.equal(res.trace.segments[0].rateDerivation, "3.50 - 50/100");
});

test("spread=0 与倍率 1 在同区间逐分等价", () => {
  const spread = buildSegments({
    ...baseParams,
    options: { rateMode: RATE_MODE.SPREAD, spreadBp: 0 },
  });
  const multiplier = buildSegments({
    ...baseParams,
    options: { rateMode: RATE_MODE.MULTIPLIER },
  });
  assert.ok(approx(spread.trace.totalInterest, multiplier.trace.totalInterest));
});

test("跨调息点：固定 BP 随 LPR 浮动，各段执行利率跟随报价", () => {
  const res = buildSegments({
    ...baseParams,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
    options: { rateMode: RATE_MODE.SPREAD, spreadBp: 30 },
  });
  assert.equal(res.ok, true);
  // 三段报价 3.50 / 4.00 / 4.20，加 30BP(0.30) → 3.80 / 4.30 / 4.50
  const rates = res.rows.map((r) => r.effectiveRate);
  assert.deepEqual(rates, [3.8, 4.3, 4.5]);
  assert.ok(res.rows.every((r) => r.spreadBp === 30 && r.rateMode === "spread"));
});

test("trace 记录利率方式与加点，rows 含执行利率字段", () => {
  const res = buildSegments({
    ...baseParams,
    options: { rateMode: RATE_MODE.SPREAD, spreadBp: 15 },
  });
  assert.equal(res.trace.rateMode, "spread");
  assert.equal(res.trace.spreadBp, 15);
  assert.ok(res.rows.every((r) => typeof r.effectiveRate === "number"));
});

test("buildRepaymentRateSchedule：spread 模式时间表利率 = 报价 + BP/100", () => {
  const schedule = buildRepaymentRateSchedule({
    timeline: LPR,
    lprY: "oneY",
    endDate: "2024-06-30",
    rateMode: RATE_MODE.SPREAD,
    spreadBp: 50,
  });
  const byDate = Object.fromEntries(schedule.map((s) => [s.effectiveDate, s.ratePct]));
  assert.equal(byDate["2024-01-01"], 4.0); // 3.5 + 0.5
  assert.equal(byDate["2024-06-01"], 4.7); // 4.2 + 0.5
});

test("回归：默认（不传 rateMode）仍为倍率口径，结果与显式 multiplier 一致", () => {
  const legacy = buildSegments({ ...baseParams, options: { convention: "ACT/365" } });
  const explicit = buildSegments({
    ...baseParams,
    options: { convention: "ACT/365", rateMode: RATE_MODE.MULTIPLIER },
  });
  assert.ok(approx(legacy.trace.totalInterest, explicit.trace.totalInterest));
  assert.equal(legacy.trace.rateMode, RATE_MODE.MULTIPLIER);
});

test("反向核对：spread 模式各检查项全部通过（含算式求值与逐段复算）", () => {
  const res = buildSegments({
    ...baseParams,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
    options: { rateMode: RATE_MODE.SPREAD, spreadBp: 30 },
  });
  const report = reconcileInterest({ result: res, lprArr: LPR });
  assert.equal(report.ok, true);
  assert.equal(report.passed, true, JSON.stringify(report.checks.filter((c) => !c.passed)));
  // 逐段复算与纸面算式两个关键检查必须通过
  const recalc = report.checks.find((c) => c.id === "SEGMENT_RECALC");
  const formula = report.checks.find((c) => c.id === "FORMULA_EVAL");
  assert.equal(recalc.passed, true);
  assert.equal(formula.passed, true);
});
