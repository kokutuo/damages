import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSegments,
  buildInterestStatement,
  adaptStandardStatement,
  formatMoney,
  describeRateSource,
  describeRateKind,
  describeConvention,
  buildRateDataVersion,
  RATE_SOURCE,
  RATE_MODE,
} from "../src/engine/index.js";

const EPS = 1e-9;
const approx = (a, b) => Math.abs(a - b) <= EPS;

// 合成 LPR（严格倒序），不依赖线上 lpr.json，避免 Actions 更新数据导致用例漂移
const lprArr = [
  { date: "2024-06-20", oneY: "3.45", fiveY: "3.95" },
  { date: "2024-01-20", oneY: "3.55", fiveY: "4.20" },
  { date: "2023-12-20", oneY: "3.45", fiveY: "4.20" },
];
const form = {
  total: 100000,
  startDate: "2024-01-01",
  endDate: "2024-07-31",
  rate: 1,
  lprY: "oneY",
};

function buildSimple(overrides = {}) {
  const result = buildSegments({ lprArr, ...form, ...overrides });
  assert.equal(result.ok, true);
  return result;
}

test("formatMoney: 两位小数 + 千分位，舍入口径与 round 一致", () => {
  assert.equal(formatMoney(1234567.891), "1,234,567.89");
  assert.equal(formatMoney(100000), "100,000.00");
  assert.equal(formatMoney(179.58904109589042), "179.59");
  assert.equal(formatMoney(0), "0.00");
});

test("标签函数: 利率来源/档次/惯例的中文映射覆盖两套体系", () => {
  assert.ok(describeRateSource(RATE_SOURCE.LPR).includes("LPR"));
  assert.ok(describeRateSource(RATE_SOURCE.BENCHMARK).includes("基准利率"));
  assert.equal(describeRateKind(RATE_SOURCE.LPR, "oneY"), "一年期 LPR");
  assert.equal(describeRateKind(RATE_SOURCE.LPR, "fiveY"), "五年期以上 LPR");
  assert.ok(describeRateKind(RATE_SOURCE.BENCHMARK, "oneY").includes("一年以内"));
  assert.ok(describeRateKind(RATE_SOURCE.BENCHMARK, "fiveY").includes("五年以上"));
  assert.ok(describeConvention("ACT/365").includes("365"));
  assert.ok(describeConvention("ACT/360").includes("360"));
  assert.ok(describeConvention("30/360").includes("30"));
  assert.equal(describeConvention("UNKNOWN"), "UNKNOWN");
});

test("单利文书: 标题、生成日、案件信息（trim 且空白字段省略）", () => {
  const result = buildSimple();
  const { ok, statement } = buildInterestStatement({
    result,
    form,
    meta: {
      generatedAt: "2026-12-03",
      claimant: "  甲公司 ",
      respondent: " 乙 ",
      caseNo: "  ",
    },
  });
  assert.equal(ok, true);
  assert.equal(statement.title, "利息计算说明书");
  assert.equal(statement.generatedAt, "2026-12-03");
  assert.deepEqual(statement.case, { claimant: "甲公司", respondent: "乙" });
});

test("单利文书: 案件信息全空时 case 为空对象，未传 generatedAt 时为 null", () => {
  const result = buildSimple();
  const { statement } = buildInterestStatement({ result, form });
  assert.deepEqual(statement.case, {});
  assert.equal(statement.generatedAt, null);
});

test("单利文书: 计算要素八项，口径与表单一致", () => {
  const result = buildSimple();
  const { statement } = buildInterestStatement({ result, form });
  const labels = statement.parameters.map((p) => p.label);
  assert.equal(labels.length, 8);
  assert.ok(labels.includes("计算本金（元）"));
  assert.ok(labels.includes("计息惯例"));
  const byLabel = Object.fromEntries(
    statement.parameters.map((p) => [p.label, p.value])
  );
  assert.equal(byLabel["计算本金（元）"], "100,000.00");
  assert.equal(byLabel["利率倍率"], "× 1");
  assert.ok(byLabel["计息惯例"].includes("ACT/365"));
  assert.equal(byLabel["截止日是否计入"], "是（含截止日）");
  assert.equal(byLabel["计息方式"], "单利");
});

test("单利文书: 三段明细字段、利率公布日回溯与合并段聚合算式", () => {
  const result = buildSimple();
  const { statement } = buildInterestStatement({ result, form });
  assert.equal(statement.segments.length, 3);
  const first = statement.segments[0];
  assert.equal(first.index, 1);
  assert.equal(first.start, "2024-01-01");
  assert.equal(first.end, "2024-01-19");
  assert.equal(first.days, 19);
  assert.equal(first.rateSource, RATE_SOURCE.LPR);
  assert.equal(first.rateSourceDate, "2023-12-20");
  assert.equal(first.rateValue, "3.45");
  assert.equal(first.formula, "100000 × 19 × 3.45 × 1 / 365 / 100");
  assert.equal(first.interestText, "179.59");
  assert.ok(first.rateSourceLabel.includes("LPR"));
  // 第二段为调息段，公布日为 2024-01-20
  assert.equal(statement.segments[1].rateSourceDate, "2024-01-20");
  assert.equal(statement.segments[1].rateValue, "3.55");
});

test("单利文书: 天数守恒 213 天，分段利息合计等于 trace 总利息", () => {
  const result = buildSimple();
  const { statement } = buildInterestStatement({ result, form });
  const sumDays = statement.segments.reduce((s, x) => s + x.days, 0);
  const sumInterest = statement.segments.reduce((s, x) => s + x.interest, 0);
  assert.equal(sumDays, 213);
  assert.equal(statement.totals.totalDays, 213);
  assert.ok(approx(sumInterest, statement.totals.totalInterest));
  assert.ok(approx(statement.totals.totalInterest, 2054.931506849315));
  assert.equal(statement.totals.totalInterestText, "2,054.93");
});

test("倍率 1.5: 要素与算式同步反映倍率", () => {
  const result = buildSimple({ rate: 1.5 });
  const { statement } = buildInterestStatement({ result, form: { ...form, rate: 1.5 } });
  const byLabel = Object.fromEntries(
    statement.parameters.map((p) => [p.label, p.value])
  );
  assert.equal(byLabel["利率倍率"], "× 1.5");
  assert.ok(statement.segments[0].formula.endsWith("× 1.5 / 365 / 100"));
});

test("算头不算尾: 要素文案与总天数同步扣减 1 天", () => {
  const result = buildSimple({ options: { includeEndDate: false } });
  const { statement } = buildInterestStatement({
    result,
    form: { ...form, options: { includeEndDate: false } },
  });
  const byLabel = Object.fromEntries(
    statement.parameters.map((p) => [p.label, p.value])
  );
  assert.equal(byLabel["截止日是否计入"], "否（算头不算尾）");
  assert.equal(statement.totals.totalDays, 212);
});

test("复利文书: 不合并分段，算式逐段采用结转本息（与 trace 一致）", () => {
  const result = buildSimple({ options: { interestType: "compound" } });
  const { statement } = buildInterestStatement({
    result,
    form: { ...form, options: { interestType: "compound" } },
  });
  assert.equal(statement.segments.length, result.trace.segments.length);
  const byLabel = Object.fromEntries(
    statement.parameters.map((p) => [p.label, p.value])
  );
  assert.equal(byLabel["计息方式"], "复利（逐段结转本息）");
  statement.segments.forEach((seg, i) => {
    assert.equal(seg.formula, result.trace.segments[i].formula);
  });
  // 第二段基数已含第一段利息，不再是初始本金
  assert.ok(!statement.segments[1].formula.startsWith("100000 ×"));
});

test("跨改革期: 2019 年前分段标注央行基准来源与公布日", () => {
  const benchmarkArr = [{ date: "2015-10-24", oneY: "4.35", fiveY: "4.90" }];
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
  const { statement } = buildInterestStatement({ result, form: form2 });
  const first = statement.segments[0];
  assert.equal(first.rateSource, RATE_SOURCE.BENCHMARK);
  assert.ok(first.rateSourceLabel.includes("贷款基准利率"));
  assert.equal(first.rateSourceDate, "2015-10-24");
  assert.equal(first.rateValue, "4.35");
});

test("脚注: 含来源、口径、舍入与免责声明四类说明", () => {
  const result = buildSimple();
  const { statement } = buildInterestStatement({ result, form });
  assert.equal(statement.footnotes.length, 4);
  assert.ok(statement.footnotes.some((t) => t.includes("利率来源")));
  assert.ok(statement.footnotes.some((t) => t.includes("舍入")));
  assert.ok(statement.footnotes.some((t) => t.includes("不构成法律意见")));
});

test("错误码: 无效结果/空分段/缺表单分别返回明确 code", () => {
  assert.equal(
    buildInterestStatement({ result: { ok: false, code: "X" }, form }).code,
    "INVALID_RESULT"
  );
  assert.equal(
    buildInterestStatement({ result: { ok: true, segments: [] }, form }).code,
    "EMPTY_RESULT"
  );
  assert.equal(
    buildInterestStatement({
      result: buildSimple(),
      form: { startDate: "", endDate: "" },
    }).code,
    "MISSING_FORM"
  );
});

test("数据版本：标准模型未注入时 dataVersion 为 null；注入后按分段来源裁剪附录", () => {
  // 门控：不传 meta.dataVersion 时模型不出现附录，旧契约保持不变
  const withoutDv = buildInterestStatement({ result: buildSimple(), form }).statement;
  assert.equal(withoutDv.dataVersion, null);

  // LPR-only 分段 → 附录仅 LPR 块
  const metaDv = { dataVersion: buildRateDataVersion({ lprArr }) };
  const withDv = buildInterestStatement({ result: buildSimple(), form, meta: metaDv }).statement;
  assert.equal(withDv.dataVersion.heading, "附：利率数据版本与来源");
  assert.equal(withDv.dataVersion.type, "params");
  assert.equal(withDv.dataVersion.items.length, 1);
  assert.equal(withDv.dataVersion.items[0].label, "LPR 数据版本");
  assert.ok(withDv.dataVersion.items[0].value.includes("截至 2024-06-20"));
  assert.ok(withDv.dataVersion.items[0].value.includes("FNV1A32:"));

  // 跨改革期分段 → 附录同时含 LPR 与央行基准两块
  const benchmarkArr = [{ date: "2015-10-24", oneY: "4.35", fiveY: "4.90" }];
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
  const crossResult = buildSegments({ lprArr: lpr2, benchmarkArr, ...form2 });
  const crossDv = { dataVersion: buildRateDataVersion({ lprArr: lpr2, benchmarkArr }) };
  const crossStmt = buildInterestStatement({ result: crossResult, form: form2, meta: crossDv }).statement;
  const labels = crossStmt.dataVersion.items.map((it) => it.label);
  assert.ok(labels.includes("LPR 数据版本"));
  assert.ok(labels.includes("央行基准利率数据版本"));
});

// ---------- 阶段 A：LPR±BP 加点模式文书 ----------

function buildSpreadStatement(spreadBp = 50) {
  const options = { rateMode: RATE_MODE.SPREAD, spreadBp };
  const result = buildSimple({ options });
  const { statement } = buildInterestStatement({
    result,
    form: { ...form, options },
  });
  return statement;
}

test("加点文书: 顶层记录利率方式，要素区用「利率方式/加点幅度」替换「利率倍率」", () => {
  const statement = buildSpreadStatement(50);
  assert.equal(statement.rateMode, RATE_MODE.SPREAD);
  assert.equal(statement.spreadBp, 50);
  const labels = statement.parameters.map((p) => p.label);
  assert.ok(labels.includes("利率方式"));
  assert.ok(labels.includes("加点幅度"));
  assert.ok(!labels.includes("利率倍率"));
  // 倍率项（1 项）被替换为两项，要素总数由 8 增至 9
  assert.equal(labels.length, 9);
  const byLabel = Object.fromEntries(
    statement.parameters.map((p) => [p.label, p.value])
  );
  assert.equal(
    byLabel["加点幅度"],
    "+50 BP（执行利率 = 当期 LPR + 50/100）"
  );
});

test("加点文书: 分段保留 LPR 报价，另列执行利率，算式为纯乘除（不含倍率连乘）", () => {
  const statement = buildSpreadStatement(50);
  const first = statement.segments[0];
  // rateValue 仍是原始 LPR，供 STATEMENT_CONSISTENCY 比对；执行利率单列
  assert.equal(first.rateValue, "3.45");
  assert.equal(first.rateMode, RATE_MODE.SPREAD);
  assert.equal(first.effectiveRate, 3.95);
  assert.equal(first.rateDerivation, "3.45 + 50/100");
  assert.equal(first.formula, "100000 × 19 × 3.95 / 365 / 100");
  // 各段执行利率 = 当期 LPR + 0.50，随调息浮动
  assert.deepEqual(
    statement.segments.map((s) => s.effectiveRate),
    [3.95, 4.05, 3.95]
  );
});

test("加点文书: 负 BP 的要素文案与脚注使用减号，执行利率随之下浮", () => {
  const statement = buildSpreadStatement(-50);
  const byLabel = Object.fromEntries(
    statement.parameters.map((p) => [p.label, p.value])
  );
  assert.ok(byLabel["加点幅度"].startsWith("-50 BP"));
  assert.ok(byLabel["加点幅度"].includes("LPR - 50/100"));
  assert.equal(statement.segments[0].effectiveRate, 2.95);
  assert.equal(statement.segments[0].rateDerivation, "3.45 - 50/100");
  assert.ok(
    statement.footnotes.some(
      (t) => t.includes("执行年利率") && t.includes("- 50/100")
    )
  );
});

test("适配器: 加点模式分段表列为 LPR/执行利率，单元格取执行利率数值", () => {
  const statement = buildSpreadStatement(50);
  const unified = adaptStandardStatement({ statement });
  const table = unified.sections.find((s) => s.type === "table");
  const colLabels = table.columns.map((c) => c.label);
  assert.ok(colLabels.includes("LPR(%)"));
  assert.ok(colLabels.includes("执行利率(%)"));
  assert.ok(!colLabels.includes("倍率"));
  // 首数据行（末行为合计）
  const firstRow = table.rows[0];
  assert.equal(firstRow.rateValue, "3.45");
  assert.equal(firstRow.multiplierText, 3.95);
});

test("适配器: 倍率模式维持年利率/倍率两列，回归零变化", () => {
  const result = buildSimple();
  const { statement } = buildInterestStatement({ result, form });
  const unified = adaptStandardStatement({ statement });
  const table = unified.sections.find((s) => s.type === "table");
  const colLabels = table.columns.map((c) => c.label);
  assert.ok(colLabels.includes("年利率(%)"));
  assert.ok(colLabels.includes("倍率"));
  assert.ok(!colLabels.includes("执行利率(%)"));
  assert.equal(table.rows[0].multiplierText, "× 1");
});
