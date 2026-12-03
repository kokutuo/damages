import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSegments,
  buildInterestStatement,
  reconcileInterest,
  evaluateFormulaText,
  CHECK_ID,
} from "../src/engine/index.js";

const EPS = 1e-9;
const approx = (a, b) => Math.abs(a - b) <= EPS;

// 合成 LPR（严格倒序），不依赖线上 lpr.json，避免 Actions 更新数据导致用例漂移
const lprArr = [
  { date: "2024-06-20", oneY: "3.45", fiveY: "3.95" },
  { date: "2024-01-20", oneY: "3.55", fiveY: "4.20" },
  { date: "2023-12-20", oneY: "3.45", fiveY: "4.20" },
];
const benchmarkArr = [{ date: "2015-10-24", oneY: "4.35", fiveY: "4.90" }];
const form = {
  total: 100000,
  startDate: "2024-01-01",
  endDate: "2024-07-31",
  rate: 1,
  lprY: "oneY",
};

function build(overrides = {}) {
  const result = buildSegments({ lprArr, ...form, ...overrides });
  assert.equal(result.ok, true);
  return result;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function failedIds(report) {
  return report.checks.filter((c) => !c.skipped && !c.passed).map((c) => c.id);
}

test("evaluateFormulaText: 仅乘除左结合求值，支持全角乘号，拒绝 eval", () => {
  const r = evaluateFormulaText("100000 × 19 × 3.45 × 1 / 365 / 100");
  assert.equal(r.ok, true);
  assert.ok(approx(r.value, 179.58904109589042));
  assert.equal(evaluateFormulaText("").code, "EMPTY_FORMULA");
  assert.equal(evaluateFormulaText("abc").code, "UNPARSEABLE_FORMULA");
});

test("单利核对: 8 项检查全部通过，汇总指标与独立复算一致", () => {
  const result = build();
  const { statement } = buildInterestStatement({ result, form });
  const report = reconcileInterest({
    result,
    statement,
    lprArr,
    meta: { reconciledAt: "2026-12-03" },
  });
  assert.equal(report.ok, true);
  assert.equal(report.passed, true);
  assert.equal(report.reconciledAt, "2026-12-03");
  assert.equal(report.checks.length, 8);
  assert.deepEqual(failedIds(report), []);
  assert.equal(report.summary.totalChecks, 8);
  assert.equal(report.summary.failedChecks, 0);
  assert.equal(report.summary.skippedChecks, 0);
  assert.equal(report.summary.segmentCount, 3);
  assert.equal(report.summary.totalDays, 213);
  assert.ok(approx(report.summary.totalInterest, 2054.931506849315));
  assert.ok(approx(report.summary.recalculatedTotalInterest, 2054.931506849315));
  // 同公式同运算顺序，最大段差异应仅为浮点噪声级
  assert.ok(report.summary.maxAbsDiff < 1e-9);
});

test("单利核对: 天数守恒与连续性检查独立成立，算头不算尾口径同样守恒", () => {
  const result = build({ options: { includeEndDate: false } });
  const report = reconcileInterest({ result, lprArr });
  const day = report.checks.find((c) => c.id === CHECK_ID.DAY_CONSERVATION);
  const contiguity = report.checks.find(
    (c) => c.id === CHECK_ID.SEGMENT_CONTIGUITY
  );
  assert.equal(day.passed, true);
  assert.equal(day.actual, 212);
  assert.equal(day.expected, 212);
  assert.equal(contiguity.passed, true);
});

test("复利核对: 按结转本息独立复算，全部通过且最大差异为浮点噪声", () => {
  const result = build({ options: { interestType: "compound" } });
  const report = reconcileInterest({ result, lprArr });
  assert.equal(report.passed, true);
  const recalc = report.checks.find((c) => c.id === CHECK_ID.SEGMENT_RECALC);
  assert.equal(recalc.passed, true);
  assert.ok(recalc.details[0].includes("复利本息结转"));
  assert.ok(report.summary.maxAbsDiff < 1e-9);
});

test("相邻同利率合并: 合并视图与粒度 trace 并存时核对仍全部通过", () => {
  // 两组相邻同利率（3.55 两月、3.45 两月），单利下 mergeLPR 会合并为 2 段
  const lprSame = [
    { date: "2024-03-20", oneY: "3.45", fiveY: "4.00" },
    { date: "2024-02-20", oneY: "3.45", fiveY: "4.00" },
    { date: "2024-01-20", oneY: "3.55", fiveY: "4.10" },
    { date: "2023-12-20", oneY: "3.55", fiveY: "4.10" },
  ];
  const result = buildSegments({
    lprArr: lprSame,
    total: 100000,
    startDate: "2024-01-01",
    endDate: "2024-04-30",
    rate: 1,
    lprY: "oneY",
  });
  assert.equal(result.ok, true);
  assert.equal(result.rows.length, 4); // 粒度 4 段
  assert.equal(result.segments.length, 2); // 合并 2 段
  const { statement } = buildInterestStatement({
    result,
    form: { total: 100000, startDate: "2024-01-01", endDate: "2024-04-30", rate: 1, lprY: "oneY" },
  });
  const report = reconcileInterest({ result, statement, lprArr: lprSame });
  assert.equal(report.passed, true);
  assert.deepEqual(failedIds(report), []);
  // 合计与独立复算一致，且等于手算值
  const expected =
    (100000 * 50 * 3.55) / 365 / 100 + (100000 * 71 * 3.45) / 365 / 100;
  assert.ok(approx(report.summary.totalInterest, expected));
  assert.ok(approx(report.summary.recalculatedTotalInterest, expected));
});

test("跨改革期: 央行基准段利率在 benchmark 数据中回查通过", () => {
  const lpr2 = [
    { date: "2019-09-20", oneY: "4.20", fiveY: "4.85" },
    { date: "2019-08-20", oneY: "4.25", fiveY: "4.85" },
  ];
  const form2 = {
    total: 50000,
    startDate: "2019-01-01",
    endDate: "2019-12-31",
    rate: 1,
    lprY: "oneY",
  };
  const result = buildSegments({ lprArr: lpr2, benchmarkArr, ...form2 });
  const report = reconcileInterest({
    result,
    lprArr: lpr2,
    benchmarkArr,
  });
  assert.equal(report.passed, true);
  const rate = report.checks.find((c) => c.id === CHECK_ID.RATE_SOURCE);
  assert.equal(rate.passed, true);
});

test("跨改革期: 缺少 benchmark 数据时基准段回查失败并指明公布日", () => {
  const lpr2 = [
    { date: "2019-09-20", oneY: "4.20", fiveY: "4.85" },
    { date: "2019-08-20", oneY: "4.25", fiveY: "4.85" },
  ];
  const form2 = {
    total: 50000,
    startDate: "2019-01-01",
    endDate: "2019-12-31",
    rate: 1,
    lprY: "oneY",
  };
  const result = buildSegments({ lprArr: lpr2, benchmarkArr, ...form2 });
  const report = reconcileInterest({ result, lprArr: lpr2 });
  const rate = report.checks.find((c) => c.id === CHECK_ID.RATE_SOURCE);
  assert.equal(rate.passed, false);
  assert.ok(rate.details.join(" ").includes("2015-10-24"));
});

test("篡改检测: 调高某段利息后，复算/算式/合计三项同时失败", () => {
  const result = build();
  const tampered = clone(result);
  tampered.trace.segments[0].interest += 100;
  const report = reconcileInterest({ result: tampered, lprArr });
  assert.equal(report.passed, false);
  assert.deepEqual(failedIds(report), [
    CHECK_ID.SEGMENT_RECALC,
    CHECK_ID.FORMULA_EVAL,
    CHECK_ID.TOTAL_INTEREST,
  ]);
});

test("篡改检测: 仅改利率标注时，复算与来源回查失败，但纸面算式仍自洽", () => {
  const result = build();
  const tampered = clone(result);
  tampered.trace.segments[0].rateValue = "9.99";
  const report = reconcileInterest({ result: tampered, lprArr });
  assert.deepEqual(failedIds(report), [
    CHECK_ID.SEGMENT_RECALC,
    CHECK_ID.RATE_SOURCE,
  ]);
  // 算式文本未改、利息未改，故 FORMULA_EVAL 与 TOTAL_INTEREST 仍通过
  const formula = report.checks.find((c) => c.id === CHECK_ID.FORMULA_EVAL);
  assert.equal(formula.passed, true);
});

test("文书誊写: 天数被改时仅 STATEMENT_CONSISTENCY 失败", () => {
  const result = build();
  const { statement } = buildInterestStatement({ result, form });
  const badStatement = clone(statement);
  badStatement.segments[0].days = 999;
  const report = reconcileInterest({
    result,
    statement: badStatement,
    lprArr,
  });
  assert.deepEqual(failedIds(report), [CHECK_ID.STATEMENT_CONSISTENCY]);
});

test("可选输入缺省: 不传原始数据与文书时对应检查标记 skipped 且整体仍通过", () => {
  const result = build();
  const report = reconcileInterest({ result });
  assert.equal(report.passed, true);
  const skipped = report.checks.filter((c) => c.skipped).map((c) => c.id);
  assert.deepEqual(skipped, [
    CHECK_ID.RATE_SOURCE,
    CHECK_ID.STATEMENT_CONSISTENCY,
  ]);
  assert.equal(report.summary.skippedChecks, 2);
  assert.equal(report.summary.failedChecks, 0);
});

test("错误输入: 无效结果与空 trace 返回明确错误码", () => {
  assert.equal(
    reconcileInterest({ result: { ok: false, code: "X" } }).code,
    "INVALID_RESULT"
  );
  assert.equal(
    reconcileInterest({ result: { ok: true, trace: { segments: [] } } }).code,
    "EMPTY_TRACE"
  );
});
