/**
 * S1-3 / S1-4 专项举证文书模型单测。
 * 用最小 mock 利率数据自包含（不依赖 lpr.json 条数），断言文书结构、关键数值与法条。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calcDoubleDebtInterest,
  getLprFourTimesCap,
  evaluatePrivateLendingRate,
  calcLprCapInterest,
  calcSalesContractOverdueInterest,
  calcRepaymentAllocation,
  buildRepaymentRateSchedule,
  calcPenaltyCompound,
  reconcilePenaltyCompound,
  buildDoubleDebtStatement,
  buildLprCapStatement,
  buildSalesOverdueStatement,
  buildRepaymentStatement,
  buildPenaltyCompoundStatement,
  buildRateDataVersion,
} from "../src/engine/index.js";

const EPS = 1e-6;
const approx = (a, b) => Math.abs(a - b) < EPS;

// 倒序一年期 LPR mock：覆盖 2023-12-20（3.45）与 2024-05-20（3.45）两个锚点
const lprArr = [
  { date: "2024-06-20", oneY: "3.35" },
  { date: "2024-05-20", oneY: "3.45" },
  { date: "2024-02-20", oneY: "3.45" },
  { date: "2023-12-20", oneY: "3.45" },
];

const META = {
  claimant: "张三",
  respondent: "李四",
  caseNo: "（2024）京0105民初1234号",
  generatedAt: "2024-07-01",
};

// 含利率数据版本的 meta：LPR 用 mock，另给一条央行基准用于跨体系裁剪断言
const benchmarkMock = [{ date: "2015-10-24", oneY: "4.35", fiveY: "4.90" }];
const META_WITH_DV = {
  ...META,
  dataVersion: buildRateDataVersion({ lprArr, benchmarkArr: benchmarkMock }),
};

const DV_HEADING = "附：利率数据版本与来源";

function findDataVersionSection(statement) {
  return (statement.sections || []).find((s) => s.heading === DV_HEADING) || null;
}

// 把文书中所有字符串拼起来，便于断言某数值/法条确实进入文书
function flattenText(statement) {
  const parts = [statement.title];
  for (const sec of statement.sections || []) {
    if (sec.type === "params") {
      for (const it of sec.items) parts.push(it.label, String(it.value));
    } else if (sec.type === "table") {
      for (const col of sec.columns) parts.push(col.label);
      for (const row of sec.rows) parts.push(...Object.values(row).map(String));
    } else if (sec.type === "text") {
      parts.push(...sec.lines);
    }
  }
  return parts.join("｜");
}

test("加倍债务利息文书：结构完整、数值与法条正确", () => {
  const r = calcDoubleDebtInterest({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
  });
  assert.equal(r.ok, true);
  const built = buildDoubleDebtStatement({ result: r, meta: META });
  assert.equal(built.ok, true);
  const st = built.statement;
  assert.equal(st.title, "迟延履行加倍部分债务利息计算说明书");
  assert.equal(st.case.claimant, "张三");
  assert.equal(st.sections.length, 4);
  const text = flattenText(st);
  assert.ok(text.includes("1,592.50"), "应含利息 1592.50");
  assert.ok(text.includes("91"));
  assert.ok(text.includes("万分之一点七五"));
  assert.ok(text.includes("法释〔2014〕8号"));
  assert.ok(text.includes("不构成法律意见"));
  // 计算明细段有一行数据
  const detail = st.sections.find((s) => s.type === "table");
  assert.equal(detail.rows.length, 1);
  assert.equal(detail.rows[0].formula, "100000 × 0.000175 × 91");
});

test("四倍 LPR 上限文书：仅上限（无判定/计息）时结构正确", () => {
  const cap = getLprFourTimesCap(lprArr, "2024-01-15");
  assert.equal(cap.ok, true);
  const built = buildLprCapStatement({ cap, meta: META });
  assert.equal(built.ok, true);
  const st = built.statement;
  assert.equal(st.title, "民间借贷四倍 LPR 司法保护上限说明书");
  assert.ok(flattenText(st).includes("13.8"));
  assert.ok(flattenText(st).includes("2023-12-20"));
  assert.ok(flattenText(st).includes("第二十五条"));
  // 无判定/计息时只有 要素 + 说明 两段
  assert.equal(st.sections.length, 2);
});

test("四倍 LPR 上限文书：含超限判定与计息时三段齐全", () => {
  const cap = getLprFourTimesCap(lprArr, "2024-01-15");
  const ev = evaluatePrivateLendingRate({
    lprArr,
    contractDate: "2024-01-15",
    agreedAnnualRatePct: 15,
  });
  const interest = calcLprCapInterest({
    lprArr,
    contractDate: "2024-01-15",
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
  });
  assert.equal(ev.ok, true);
  assert.equal(interest.ok, true);
  const built = buildLprCapStatement({ cap, evaluation: ev, interest, meta: META });
  assert.equal(built.ok, true);
  const text = flattenText(built.statement);
  assert.ok(text.includes("15"));
  assert.ok(text.includes("超过保护上限"));
  assert.ok(text.includes("1.2"));
  assert.ok(text.includes("6,881.10"), "182 天按 13.8% 计息 ≈ 6881.10");
});

test("四倍 LPR 上限文书：cap 无效返回错误码", () => {
  const cap = getLprFourTimesCap(lprArr, "2018-01-01"); // 改革前
  assert.equal(cap.ok, false);
  const built = buildLprCapStatement({ cap });
  assert.equal(built.ok, false);
  assert.ok(built.code);
});

test("买卖加计文书：派生利率、数值与法条正确", () => {
  const r = calcSalesContractOverdueInterest({
    lprArr,
    principal: 50000,
    breachDate: "2024-06-15",
    startDate: "2024-06-15",
    endDate: "2024-09-14",
    surcharge: 0.5,
  });
  assert.equal(r.ok, true);
  const built = buildSalesOverdueStatement({ result: r, meta: META });
  assert.equal(built.ok, true);
  const st = built.statement;
  assert.equal(st.title, "买卖合同逾期付款损失计算说明书");
  assert.equal(st.sections.length, 4);
  const text = flattenText(st);
  assert.ok(text.includes("5.175"));
  assert.ok(text.includes("50%"));
  assert.ok(text.includes("652.19"), "92 天 5 万按 5.175% ≈ 652.19");
  assert.ok(text.includes("第十八条"));
  assert.ok(text.includes("3.45 × (1 + 0.5)"));
});

test("还款冲抵文书：汇总、冲抵明细、分段轨迹三表齐全且守恒", () => {
  const timeline = [
    { date: "2024-04-01", oneY: "4.0", fiveY: "4.2", source: "lpr" },
    { date: "2024-01-01", oneY: "3.65", fiveY: "4.0", source: "lpr" },
  ];
  const schedule = buildRepaymentRateSchedule({
    timeline,
    lprY: "oneY",
    endDate: "2024-06-30",
  });
  const r = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
    rateSchedule: schedule,
    repayments: [
      { date: "2024-03-31", amount: 20000 },
      { date: "2024-05-31", amount: 30000 },
    ],
    expenses: [{ date: "2024-02-01", amount: 1000 }],
  });
  assert.equal(r.ok, true);
  const built = buildRepaymentStatement({ result: r, meta: META });
  assert.equal(built.ok, true);
  const st = built.statement;
  assert.equal(st.title, "分期还款冲抵计算说明书");
  // 5 段：要素 / 汇总 / 冲抵明细 / 分段轨迹 / 说明
  assert.equal(st.sections.length, 5);
  const text = flattenText(st);
  assert.ok(text.includes("第五百六十一条"));
  assert.ok(text.includes("费用 → 利息 → 主债务（本金）"));
  // 冲抵明细行数 = 还款笔数
  const alloc = st.sections.find((s) => s.heading && s.heading.includes("逐笔冲抵"));
  assert.equal(alloc.rows.length, 2);
  // 守恒：已冲本金 + 剩余本金 = 初始本金 100000
  const s = r.summary;
  assert.ok(approx(s.principalSettled + s.principalOutstanding, 100000));
  // 文书中含剩余本金（格式化）
  assert.ok(text.includes("100,000.00") || text.includes(formatCheck(s.principalOutstanding)));
  // 无效结果返回错误
  const bad = buildRepaymentStatement({ result: { ok: false } });
  assert.equal(bad.ok, false);
});

test("文书 meta 留空时不渲染案件首部且 generatedAt 可空", () => {
  const r = calcDoubleDebtInterest({ principal: 1000, startDate: "2024-01-01", endDate: "2024-01-31" });
  const built = buildDoubleDebtStatement({ result: r, meta: {} });
  assert.equal(built.ok, true);
  assert.deepEqual(built.statement.case, {});
  assert.equal(built.statement.generatedAt, null);
});

test("数据版本：未注入 dataVersion 时所有文书均不渲染附录（向后兼容）", () => {
  const dbl = buildDoubleDebtStatement({
    result: calcDoubleDebtInterest({ principal: 1000, startDate: "2024-01-01", endDate: "2024-01-31" }),
    meta: META,
  }).statement;
  const cap = buildLprCapStatement({ cap: getLprFourTimesCap(lprArr, "2024-01-15"), meta: META }).statement;
  assert.equal(findDataVersionSection(dbl), null);
  assert.equal(findDataVersionSection(cap), null);
});

test("数据版本：加倍债务附录为文本说明，显式注明不引用报价数据", () => {
  const r = calcDoubleDebtInterest({ principal: 100000, startDate: "2024-01-01", endDate: "2024-03-31" });
  const st = buildDoubleDebtStatement({ result: r, meta: META_WITH_DV }).statement;
  assert.equal(st.sections.length, 5, "原 4 段 + 附录 1 段");
  const dv = findDataVersionSection(st);
  assert.ok(dv, "应渲染数据版本附录");
  assert.equal(dv.type, "text");
  assert.ok(dv.lines[0].includes("不引用 LPR 或央行贷款基准利率报价数据"));
  // 编号章节保持不变，附录位于「三、计算结果」与「四、说明与依据」之间
  const idx = st.sections.findIndex((s) => s.heading === DV_HEADING);
  assert.equal(st.sections[idx - 1].heading, "三、计算结果");
  assert.equal(st.sections[idx + 1].heading, "四、说明与依据");
});

test("数据版本：四倍 LPR 上限与买卖加计附录仅含 LPR 数据块", () => {
  const cap = getLprFourTimesCap(lprArr, "2024-01-15");
  const capStmt = buildLprCapStatement({ cap, meta: META_WITH_DV }).statement;
  const capDv = findDataVersionSection(capStmt);
  assert.ok(capDv && capDv.type === "params");
  assert.equal(capDv.items.length, 1, "只引用 LPR，不应出现央行基准块");
  assert.equal(capDv.items[0].label, "LPR 数据版本");
  assert.ok(capDv.items[0].value.includes("FNV1A32:"));
  assert.ok(flattenText(capStmt).includes("2024-06-20"), "应含 LPR 数据截止日");

  const sales = calcSalesContractOverdueInterest({
    lprArr,
    principal: 50000,
    breachDate: "2024-06-15",
    startDate: "2024-06-15",
    endDate: "2024-09-14",
  });
  const salesStmt = buildSalesOverdueStatement({ result: sales, meta: META_WITH_DV }).statement;
  const salesDv = findDataVersionSection(salesStmt);
  assert.ok(salesDv && salesDv.type === "params");
  assert.equal(salesDv.items.length, 1);
  assert.equal(salesStmt.sections.length, 5, "原 4 段 + 附录 1 段");
});

test("数据版本：还款冲抵附录按分段轨迹实际来源裁剪，跨体系时两块齐全", () => {
  // 仅 LPR 时间线：附录只含 LPR 块
  const lprOnlyTimeline = [
    { date: "2024-04-01", oneY: "4.0", fiveY: "4.2", source: "lpr" },
    { date: "2024-01-01", oneY: "3.65", fiveY: "4.0", source: "lpr" },
  ];
  const r1 = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
    rateSchedule: buildRepaymentRateSchedule({ timeline: lprOnlyTimeline, lprY: "oneY", endDate: "2024-06-30" }),
    repayments: [{ date: "2024-03-31", amount: 20000 }],
    expenses: [],
  });
  const s1 = buildRepaymentStatement({ result: r1, meta: META_WITH_DV }).statement;
  const dv1 = findDataVersionSection(s1);
  assert.ok(dv1);
  assert.equal(dv1.items.length, 1);
  assert.equal(dv1.items[0].label, "LPR 数据版本");

  // 跨体系时间线（含央行基准段）：附录应同时出现 LPR 与央行基准两块
  const mixedTimeline = [
    { date: "2024-04-01", oneY: "4.0", fiveY: "4.2", source: "lpr" },
    { date: "2015-10-24", oneY: "4.35", fiveY: "4.90", source: "benchmark" },
  ];
  const r2 = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2015-10-24",
    endDate: "2024-06-30",
    rateSchedule: buildRepaymentRateSchedule({ timeline: mixedTimeline, lprY: "oneY", endDate: "2024-06-30" }),
    repayments: [{ date: "2024-03-31", amount: 20000 }],
    expenses: [],
  });
  const s2 = buildRepaymentStatement({ result: r2, meta: META_WITH_DV }).statement;
  const dv2 = findDataVersionSection(s2);
  assert.ok(dv2);
  const labels = dv2.items.map((it) => it.label);
  assert.ok(labels.includes("LPR 数据版本"));
  assert.ok(labels.includes("央行基准利率数据版本"));
  // 附录位于「四、分段计息轨迹」与「五、说明与依据」之间，编号不变
  const idx = s2.sections.findIndex((sec) => sec.heading === DV_HEADING);
  assert.equal(s2.sections[idx - 1].heading, "四、分段计息轨迹");
  assert.equal(s2.sections[idx + 1].heading, "五、说明与依据");
});

function formatCheck(n) {
  // 与 formatMoney 同口径的千分位两位小数，用于断言文本存在
  const fixed = Number(n).toFixed(2);
  const [i, d] = fixed.split(".");
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${d}`;
}

// ===== S-EXT 阶段 C：罚息 / 复利 / 正常利息组合说明书 =====

const PC_FLAT_SCHEDULE = [
  { effectiveDate: "2023-12-20", ratePct: 4, rateSourceDate: "2023-12-20", source: "lpr" },
];

function calcPC(overrides = {}) {
  return calcPenaltyCompound({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
    rateSchedule: PC_FLAT_SCHEDULE,
    ...overrides,
  });
}

test("三费组合文书：三费全开时要素/汇总/切片/复利周期/反向核对/依据齐全", () => {
  const r = calcPC({
    charge: { interest: true, penalty: true, compound: true },
    overdueStartDate: "2024-02-01",
  });
  assert.equal(r.ok, true);
  const rec = reconcilePenaltyCompound({ result: r, meta: { reconciledAt: "2024-04-01" } });
  assert.equal(rec.passed, true);

  const built = buildPenaltyCompoundStatement({
    result: r,
    reconcileReport: rec,
    meta: META_WITH_DV,
  });
  assert.equal(built.ok, true);
  const st = built.statement;
  assert.equal(st.title, "罚息、复利、正常利息组合计算说明书");
  assert.equal(st.case.claimant, "张三");
  assert.equal(st.generatedAt, "2024-07-01");

  const text = flattenText(st);
  // 三费金额均进入文书
  assert.ok(text.includes(formatCheck(r.summary.normalInterest.accrued)));
  assert.ok(text.includes(formatCheck(r.summary.penaltyInterest.accrued)));
  assert.ok(text.includes(formatCheck(r.summary.compoundInterest.accrued)));
  assert.ok(text.includes(formatCheck(r.summary.totalAccrued)));
  assert.ok(text.includes("逾期"));
  assert.ok(text.includes("1.5"), "应含罚息因子 1.5");

  // 编号章节齐全（反向核对文本段占编号，核对表无编号）
  const headings = st.sections.map((s) => s.heading).filter(Boolean);
  for (const key of ["计算要素", "三费汇总", "逐切片计息轨迹", "按月结息周期与复利滚动", "反向核对", "说明与依据"]) {
    assert.ok(headings.some((h) => h.includes(key)), `缺少章节：${key}`);
  }

  // 切片表含罚息列
  const sliceSec = st.sections.find((s) => s.heading && s.heading.includes("逐切片"));
  const colKeys = sliceSec.columns.map((c) => c.key);
  assert.ok(colKeys.includes("overdueText"));
  assert.ok(colKeys.includes("formulaPenaltyText"));
  assert.ok(colKeys.includes("penaltyInterestText"));
  // 切片行数 = 切片数 + 合计行
  assert.equal(sliceSec.rows.length, r.slices.length + 1);

  // 反向核对表行数 = checks 数（无 heading 的 table 段，首列 key=label）
  const recTable = st.sections.find(
    (s) => s.type === "table" && s.columns && s.columns[0].key === "label"
  );
  assert.ok(recTable);
  assert.equal(recTable.rows.length, rec.checks.length);
  assert.ok(flattenText(st).includes("核对日期：2024-04-01"));

  // 数据版本附录仅 LPR，且位于末章「说明与依据」之前
  const dv = findDataVersionSection(st);
  assert.ok(dv && dv.type === "params");
  assert.equal(dv.items.length, 1);
  assert.equal(dv.items[0].label, "LPR 数据版本");
  const idx = st.sections.findIndex((s) => s.heading === DV_HEADING);
  assert.ok(st.sections[idx + 1].heading.includes("说明与依据"));
});

test("三费组合文书：仅正常利息时无罚息列/复利章节/反向核对，序号连续", () => {
  const r = calcPC();
  const built = buildPenaltyCompoundStatement({ result: r, meta: META });
  assert.equal(built.ok, true);
  const st = built.statement;
  const headings = st.sections.map((s) => s.heading).filter(Boolean);
  assert.deepEqual(headings, [
    "一、计算要素",
    "二、三费汇总",
    "三、逐切片计息轨迹",
    "四、说明与依据",
  ]);
  // 切片表无逾期/罚息列
  const sliceSec = st.sections.find((s) => s.heading && s.heading.includes("逐切片"));
  const colKeys = sliceSec.columns.map((c) => c.key);
  assert.ok(!colKeys.includes("overdueText"));
  assert.ok(!colKeys.includes("penaltyInterestText"));
  // 未传 reconcileReport：无反向核对章节
  assert.ok(!headings.some((h) => h.includes("反向核对")));
  // 无 dataVersion：无附录
  assert.equal(findDataVersionSection(st), null);
});

test("三费组合文书：结果无效返回错误码", () => {
  assert.equal(buildPenaltyCompoundStatement({ result: { ok: false } }).ok, false);
  assert.equal(
    buildPenaltyCompoundStatement({ result: { ok: true, trace: { kind: "other" } } }).ok,
    false
  );
});

test("三费组合文书：数据版本附录按 trace.rateSources 裁剪，跨体系两块齐全", () => {
  const mixed = [
    { effectiveDate: "2023-12-20", ratePct: 4, source: "lpr" },
    { effectiveDate: "2024-02-10", ratePct: 5, source: "benchmark" },
  ];
  const r = calcPC({ rateSchedule: mixed });
  assert.deepEqual(r.trace.rateSources, ["lpr", "benchmark"]);
  const st = buildPenaltyCompoundStatement({ result: r, meta: META_WITH_DV }).statement;
  const dv = findDataVersionSection(st);
  assert.ok(dv);
  const labels = dv.items.map((it) => it.label);
  assert.ok(labels.includes("LPR 数据版本"));
  assert.ok(labels.includes("央行基准利率数据版本"));
});
