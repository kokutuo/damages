/**
 * 阶段 C：罚息 / 复利 / 正常利息组合引擎单元测试（node:test，零第三方依赖）。
 * 运行：npm test
 *
 * 口径要点：
 *   - 正常利息对全程计提；罚息仅逾期段、利率=执行利率×(1+上浮)，与正常利息并列；
 *   - 复利仅对未付正常利息按起息日每月对日滚动，罚息/复利本身不进复利基数；
 *   - 三费分列；半开区间计数，天数严格守恒。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calcPenaltyCompound,
  calcManualRepayment,
  reconcilePenaltyCompound,
  evaluateFormulaText,
  DEFAULT_CHARGE,
  DEFAULT_PENALTY_MARKUP,
} from "../src/engine/index.js";

const EPS = 1e-9;
const approx = (a, b) => Math.abs(a - b) < EPS;

// 恒定 4% 利率时间表，ACT/365 下手算清晰
const flatSchedule = [
  { effectiveDate: "2023-12-20", ratePct: 4, rateSourceDate: "2023-12-20", source: "lpr" },
];

const baseParams = {
  principal: 100000,
  startDate: "2024-01-01",
  endDate: "2024-03-31", // 闰年，含截止日 91 天
  rateSchedule: flatSchedule,
};

const calc = (overrides = {}) =>
  calcPenaltyCompound({ ...baseParams, ...overrides });

const flatNormal = (days) => (100000 * days * 4) / 365 / 100;

test("DEFAULT_CHARGE：仅正常利息默认开启，常量稳定", () => {
  assert.deepEqual(DEFAULT_CHARGE, {
    interest: true,
    penalty: false,
    compound: false,
  });
  assert.equal(DEFAULT_PENALTY_MARKUP, 0.5);
  assert.ok(Object.isFrozen(DEFAULT_CHARGE));
});

test("默认（仅正常利息）：91 天守恒，利息手算 997.26，罚息复利为 0", () => {
  const r = calc();
  assert.equal(r.ok, true);
  assert.equal(r.summary.totalDays, 91);
  assert.equal(r.slices.reduce((s, x) => s + x.days, 0), 91);
  assert.ok(approx(r.summary.normalInterest.accrued, flatNormal(91)));
  assert.ok(approx(Number(r.summary.normalInterest.accrued.toFixed(2)), 997.26));
  assert.equal(r.summary.penaltyInterest.accrued, 0);
  assert.equal(r.summary.compoundInterest.accrued, 0);
  assert.equal(r.summary.compoundPeriodCount, 0);
  assert.equal(r.summary.overdueDays, 0);
});

test("与手动还款空计划的正常利息逐分相等（回归等价）", () => {
  const r = calc();
  const m = calcManualRepayment({ ...baseParams, repayments: [] });
  assert.ok(
    approx(r.summary.normalInterest.accrued, m.summary.accruedNormalInterest)
  );
});

test("三费汇总结构完整：每项含 accrued/paid/unpaid，本引擎无还款故 paid=0", () => {
  const r = calc({ charge: { interest: true, penalty: true, compound: true }, overdueStartDate: "2024-02-01" });
  for (const key of ["normalInterest", "penaltyInterest", "compoundInterest"]) {
    const f = r.summary[key];
    assert.deepEqual(Object.keys(f).sort(), ["accrued", "paid", "unpaid"]);
    assert.equal(f.paid, 0);
    assert.equal(f.unpaid, f.accrued);
  }
  assert.equal(
    r.summary.totalAccrued,
    r.summary.normalInterest.accrued +
      r.summary.penaltyInterest.accrued +
      r.summary.compoundInterest.accrued
  );
});

test("罚息：逾期起始日 2024-02-01，逾期 60 天，罚息利率=执行利率×1.5", () => {
  const r = calc({ charge: { penalty: true }, overdueStartDate: "2024-02-01" });
  assert.equal(r.ok, true);
  assert.equal(r.summary.overdueDays, 60);
  const expectedPenalty = (100000 * 60 * 4 * 1.5) / 365 / 100;
  assert.ok(approx(r.summary.penaltyInterest.accrued, expectedPenalty));
  // 正常利息仍对全程 91 天计提，不受罚息影响
  assert.ok(approx(r.summary.normalInterest.accrued, flatNormal(91)));
  // 逾期标志：仅逾期切片为 true
  assert.ok(r.slices.filter((s) => s.isOverdue).every((s) => s.start >= "2024-02-01"));
  assert.ok(r.slices.find((s) => s.isOverdue));
});

test("罚息：逾期起始日=起息日，全程 91 天逾期，罚息=正常利息×1.5", () => {
  const r = calc({ charge: { penalty: true }, overdueStartDate: "2024-01-01" });
  assert.equal(r.summary.overdueDays, 91);
  assert.ok(
    approx(
      r.summary.penaltyInterest.accrued,
      r.summary.normalInterest.accrued * 1.5
    )
  );
});

test("罚息上浮比例自定义为 0：罚息因子=1，逾期罚息=逾期段正常利息", () => {
  const r = calc({
    charge: { penalty: true },
    overdueStartDate: "2024-02-01",
    penaltyMarkup: 0,
  });
  assert.equal(r.summary.penaltyFactor, 1);
  assert.ok(approx(r.summary.penaltyInterest.accrued, flatNormal(60)));
});

test("复利：三个结息周期天数 31+29+31=91，首期复利为 0，逐期基数滚动", () => {
  const r = calc({ charge: { compound: true } });
  assert.equal(r.ok, true);
  assert.equal(r.compoundPeriods.length, 3);
  assert.deepEqual(r.compoundPeriods.map((p) => p.days), [31, 29, 31]);
  // 期首无未付正常利息 → 首期复利 0
  assert.equal(r.compoundPeriods[0].compoundInterest, 0);
  assert.ok(r.compoundPeriods[1].compoundInterest > 0);
  assert.ok(r.compoundPeriods[2].compoundInterest > r.compoundPeriods[1].compoundInterest);
  // 每期 U 滚动：uEnd = uBegin + 本期正常利息（复利不回灌）
  for (const p of r.compoundPeriods) {
    assert.ok(approx(p.uEnd, p.uBegin + p.normalInterest));
  }
  // 末期 U 仅累计正常利息，不含复利/罚息
  assert.ok(approx(r.compoundPeriods[2].uEnd, r.summary.normalInterest.accrued));
  // 合计=各期之和
  assert.ok(
    approx(
      r.summary.compoundInterest.accrued,
      r.compoundPeriods.reduce((s, p) => s + p.compoundInterest, 0)
    )
  );
});

test("复利第二期手算：U=首期正常利息 339.73，按 29 天 4% 计提", () => {
  const r = calc({ charge: { compound: true } });
  const uBegin = flatNormal(31);
  const factor = (29 / 365) * (4 / 100);
  const expected = uBegin * factor;
  assert.ok(approx(r.compoundPeriods[0].uEnd, uBegin));
  assert.ok(approx(r.compoundPeriods[1].uBegin, uBegin));
  assert.ok(approx(r.compoundPeriods[1].compoundInterest, expected));
  assert.ok(expected > 1 && expected < 1.2);
});

test("复利不把罚息纳入基数：罚息+复利同开，末期 U 仍只等于正常利息累计", () => {
  const r = calc({
    charge: { penalty: true, compound: true },
    overdueStartDate: "2024-02-01",
  });
  assert.ok(r.summary.penaltyInterest.accrued > 0);
  assert.ok(r.summary.compoundInterest.accrued > 0);
  assert.ok(
    approx(r.compoundPeriods[2].uEnd, r.summary.normalInterest.accrued)
  );
});

test("关闭正常利息：正常利息与复利均为 0（复利基数无从累计）", () => {
  const r = calc({ charge: { interest: false, compound: true } });
  assert.equal(r.summary.normalInterest.accrued, 0);
  assert.equal(r.summary.compoundInterest.accrued, 0);
  // 结息周期仍构建，但每期 uBegin/uEnd 恒为 0
  assert.ok(r.compoundPeriods.every((p) => p.uBegin === 0 && p.uEnd === 0));
});

test("利率在结息周期内调整：周期按子区间拆分累计，正常利息独立可算", () => {
  const schedule = [
    { effectiveDate: "2023-12-20", ratePct: 4, rateSourceDate: "2023-12-20", source: "lpr" },
    { effectiveDate: "2024-02-10", ratePct: 5, rateSourceDate: "2024-02-10", source: "lpr" },
  ];
  const r = calc({ rateSchedule: schedule, charge: { compound: true } });
  // 2024-02-10 落在第二结息周期（02-01~03-01）内，该周期应含 2 个切片
  const period2 = r.compoundPeriods.find((p) => p.start === "2024-02-01");
  const slicesInP2 = r.slices.filter(
    (s) => s.start >= "2024-02-01" && s.end <= "2024-03-01"
  );
  assert.equal(slicesInP2.length, 2);
  // 周期利率因子=两子区间因子之和
  const factor = slicesInP2.reduce(
    (sum, s) => sum + (s.days / 365) * (s.ratePct / 100),
    0
  );
  assert.ok(approx(period2.rateFactor, factor));
  // 全程正常利息独立重算：按各切片天数×利率
  const expected = r.slices.reduce(
    (sum, s) => sum + (100000 * s.days * s.ratePct) / 365 / 100,
    0
  );
  assert.ok(approx(r.summary.normalInterest.accrued, expected));
  assert.equal(r.summary.totalDays, 91);
});

test("算头不算尾（includeEndDate=false）：总天数 90，切片守恒", () => {
  const r = calc({ options: { includeEndDate: false } });
  assert.equal(r.summary.totalDays, 90);
  assert.equal(r.slices.reduce((s, x) => s + x.days, 0), 90);
  assert.ok(approx(r.summary.normalInterest.accrued, flatNormal(90)));
});

test("月末起息：对日按月末自然回落，结息周期连续且天数守恒", () => {
  const r = calcPenaltyCompound({
    principal: 100000,
    startDate: "2024-01-31",
    endDate: "2024-04-30",
    rateSchedule: flatSchedule,
    charge: { compound: true },
  });
  assert.equal(r.ok, true);
  const starts = r.compoundPeriods.map((p) => p.start);
  assert.ok(starts.includes("2024-02-29")); // 1/31 + 1 月 → 2/29（闰年回落）
  assert.ok(starts.includes("2024-03-31"));
  assert.equal(
    r.compoundPeriods.reduce((s, p) => s + p.days, 0),
    r.summary.totalDays
  );
});

test("切片纸面算式可被 reconcile 解析器求值，且等于对应利息", () => {
  const r = calc({ charge: { penalty: true }, overdueStartDate: "2024-02-01" });
  for (const s of r.slices) {
    const n = evaluateFormulaText(s.formulaNormal);
    assert.ok(n.ok);
    assert.ok(approx(n.value, s.normalInterest));
    if (s.isOverdue) {
      const p = evaluateFormulaText(s.formulaPenalty);
      assert.ok(p.ok);
      assert.ok(approx(p.value, s.penaltyInterest));
    } else {
      assert.equal(s.formulaPenalty, null);
    }
  }
});

test("坏数据：本金/日期/惯例/利率表各类校验码", () => {
  assert.equal(calc({ principal: 0 }).ok, false);
  assert.equal(calc({ principal: 0 }).code, "INVALID_PRINCIPAL");
  assert.equal(calc({ startDate: "2024-04-01" }).code, "DATE_ORDER_INVALID");
  assert.equal(calc({ options: { convention: "ACT/777" } }).code, "INVALID_DAY_CONVENTION");
  assert.equal(calc({ rateSchedule: [] }).code, "INVALID_RATE_SCHEDULE");
  assert.equal(
    calc({ rateSchedule: [{ effectiveDate: "2024-02-01", ratePct: 4 }] }).code,
    "NO_INITIAL_RATE"
  );
});

test("坏数据：罚息参数与费用开关校验", () => {
  // 开启罚息但缺逾期起始日
  assert.equal(calc({ charge: { penalty: true } }).code, "INVALID_OVERDUE_DATE");
  // 逾期日越界
  assert.equal(
    calc({ charge: { penalty: true }, overdueStartDate: "2023-12-31" }).code,
    "INVALID_OVERDUE_DATE"
  );
  // 负上浮比例
  assert.equal(
    calc({ charge: { penalty: true }, overdueStartDate: "2024-02-01", penaltyMarkup: -0.1 }).code,
    "INVALID_PENALTY_MARKUP"
  );
  // 非布尔开关
  assert.equal(calc({ charge: { interest: "yes" } }).code, "INVALID_CHARGE");
});

test("未开启罚息时即使传入逾期日也不计提、不报错", () => {
  const r = calc({ overdueStartDate: "2024-02-01" });
  assert.equal(r.ok, true);
  assert.equal(r.summary.penaltyInterest.accrued, 0);
  assert.equal(r.summary.overdueStartDate, null);
});

test("trace 标记 kind=penalty_compound 且记录费用开关与罚息因子", () => {
  const r = calc({ charge: { penalty: true, compound: true }, overdueStartDate: "2024-02-01" });
  assert.equal(r.trace.kind, "penalty_compound");
  assert.deepEqual(r.trace.charge, { interest: true, penalty: true, compound: true });
  assert.equal(r.trace.penaltyFactor, 1.5);
  assert.equal(r.trace.overdueStartDate, "2024-02-01");
  // 记录实际引用的利率体系（去重保序），供举证文书数据版本附录裁剪
  assert.deepEqual(r.trace.rateSources, ["lpr"]);
});

test("trace.rateSources：多体系时间表去重保序，缺 source 项被跳过", () => {
  const mixedSchedule = [
    { effectiveDate: "2023-12-20", ratePct: 4, source: "lpr" },
    { effectiveDate: "2024-02-10", ratePct: 5, source: "benchmark" },
    { effectiveDate: "2024-03-01", ratePct: 5.2 }, // 无 source，应跳过
    { effectiveDate: "2024-03-10", ratePct: 5.1, source: "lpr" }, // 重复 lpr，去重
  ];
  const r = calc({ rateSchedule: mixedSchedule });
  assert.equal(r.ok, true);
  assert.deepEqual(r.trace.rateSources, ["lpr", "benchmark"]);
});

test("反向核对：三费全开结果全部检查通过（含复利跳过项为 0）", () => {
  const r = calc({ charge: { penalty: true, compound: true }, overdueStartDate: "2024-02-01" });
  const rec = reconcilePenaltyCompound({ result: r, meta: { reconciledAt: "2024-04-01" } });
  assert.equal(rec.ok, true);
  assert.equal(rec.passed, true);
  assert.equal(rec.summary.failedChecks, 0);
  assert.equal(rec.reconciledAt, "2024-04-01");
  // 关键检查项均存在
  const ids = rec.checks.map((c) => c.id);
  for (const id of [
    "STRUCTURE",
    "DAY_CONSERVATION",
    "OVERDUE_BOUNDARY",
    "SEGMENT_RECALC",
    "PENALTY_RECALC",
    "FORMULA_EVAL",
    "COMPOUND_RECALC",
    "TOTAL_INTEREST",
  ]) {
    assert.ok(ids.includes(id));
  }
});

test("反向核对：未开复利时复利检查标记 skipped 而非失败", () => {
  const r = calc({ charge: { penalty: true }, overdueStartDate: "2024-02-01" });
  const rec = reconcilePenaltyCompound({ result: r });
  const compoundCheck = rec.checks.find((c) => c.id === "COMPOUND_RECALC");
  assert.equal(compoundCheck.skipped, true);
  assert.equal(rec.passed, true);
});

test("反向核对：篡改切片罚息可被 PENALTY_RECALC 检出", () => {
  const r = calc({ charge: { penalty: true }, overdueStartDate: "2024-02-01" });
  const tampered = JSON.parse(JSON.stringify(r));
  const overdueSlice = tampered.slices.find((s) => s.isOverdue);
  overdueSlice.penaltyInterest += 500; // 人为虚增罚息
  const rec = reconcilePenaltyCompound({ result: tampered });
  assert.equal(rec.passed, false);
  assert.ok(rec.checks.find((c) => c.id === "PENALTY_RECALC").passed === false);
  // 合计检查同样应失败
  assert.ok(rec.checks.find((c) => c.id === "TOTAL_INTEREST").passed === false);
});

test("反向核对：把复利混入基数（篡改期末 U）可被 COMPOUND_RECALC 检出", () => {
  const r = calc({ charge: { compound: true } });
  const tampered = JSON.parse(JSON.stringify(r));
  tampered.compoundPeriods[2].uEnd += 999;
  const rec = reconcilePenaltyCompound({ result: tampered });
  assert.equal(rec.passed, false);
  assert.ok(rec.checks.find((c) => c.id === "COMPOUND_RECALC").passed === false);
});

test("反向核对：非法结果与缺切片返回 INVALID_RESULT / EMPTY_TRACE", () => {
  assert.equal(reconcilePenaltyCompound({ result: { ok: false } }).code, "INVALID_RESULT");
  assert.equal(
    reconcilePenaltyCompound({ result: { ok: true, trace: { kind: "other" } } }).code,
    "INVALID_RESULT"
  );
  assert.equal(
    reconcilePenaltyCompound({
      result: { ok: true, trace: { kind: "penalty_compound" }, slices: [] },
    }).code,
    "EMPTY_TRACE"
  );
});
