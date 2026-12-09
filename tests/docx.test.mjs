/**
 * docx 渲染单测：验证统一文书模型 → docx Buffer，解压后 document.xml 含关键内容。
 * 用最小 mock 利率数据自包含（不依赖 lpr.json 条数）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { unzipSync } from "fflate";
import {
  calculateInterest,
  calcDoubleDebtInterest,
  getLprFourTimesCap,
  evaluatePrivateLendingRate,
  calcLprCapInterest,
  calcSalesContractOverdueInterest,
  calcRepaymentAllocation,
  buildRepaymentRateSchedule,
  calcPenaltyCompound,
  reconcilePenaltyCompound,
  buildInterestStatement,
  buildDoubleDebtStatement,
  buildLprCapStatement,
  buildSalesOverdueStatement,
  buildRepaymentStatement,
  buildPenaltyCompoundStatement,
  buildStatementDocument,
  reconcileInterest,
  adaptStandardStatement,
  statementToDocxBuffer,
  buildRateDataVersion,
} from "../src/engine/index.js";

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

// 真实利率数据：用于跨改革期标准说明书回归（不硬编码报价条数，Actions 会自动更新）
const lprData = JSON.parse(fs.readFileSync(new URL("../src/assets/lpr.json", import.meta.url), "utf8"));
const benchmarkData = JSON.parse(
  fs.readFileSync(new URL("../src/assets/benchmark.json", import.meta.url), "utf8")
);

/** 解压 docx buffer，取出 word/document.xml 文本。 */
function documentXml(buf) {
  assert.ok(Buffer.isBuffer(buf) || buf instanceof Uint8Array, "应为 Buffer/Uint8Array");
  assert.equal(buf[0], 0x50, "docx 应以 PK 开头（zip 魔数）");
  assert.equal(buf[1], 0x4b);
  const files = unzipSync(new Uint8Array(buf));
  assert.ok(files["word/document.xml"], "docx 应包含 word/document.xml");
  return Buffer.from(files["word/document.xml"]).toString("utf8");
}

test("docx：加倍债务文书结构与关键内容进入 document.xml", async () => {
  const r = calcDoubleDebtInterest({ principal: 100000, startDate: "2024-01-01", endDate: "2024-03-31" });
  const st = buildDoubleDebtStatement({ result: r, meta: META }).statement;
  const buf = await statementToDocxBuffer(st);
  assert.ok(buf.length > 5000, "docx 体积应合理");
  const xml = documentXml(buf);
  for (const s of [
    "迟延履行加倍部分债务利息计算说明书",
    "张三",
    "李四",
    "（2024）京0105民初1234号",
    "生成日期：2024-07-01",
    "一、计算要素",
    "二、计算明细",
    "三、计算结果",
    "四、说明与依据",
    "1,592.50",
    "100000 × 0.000175 × 91",
    "万分之一点七五",
    "法释〔2014〕8号",
    "不构成法律意见",
  ]) {
    assert.ok(xml.includes(s), `document.xml 应包含：${s}`);
  }
  // buildStatementDocument 同步返回 docx Document 实例
  assert.ok(buildStatementDocument(st));
});

test("docx：四倍 LPR 上限文书渲染三段且浮点规整为 1.2", async () => {
  const cap = getLprFourTimesCap(lprArr, "2024-01-15");
  const ev = evaluatePrivateLendingRate({ lprArr, contractDate: "2024-01-15", agreedAnnualRatePct: 15 });
  const interest = calcLprCapInterest({
    lprArr,
    contractDate: "2024-01-15",
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
  });
  const st = buildLprCapStatement({ cap, evaluation: ev, interest, meta: META }).statement;
  const xml = documentXml(await statementToDocxBuffer(st));
  for (const s of ["民间借贷四倍 LPR 司法保护上限说明书", "13.8", "15", "超过保护上限", "1.2", "6,881.10", "第二十五条"]) {
    assert.ok(xml.includes(s), `document.xml 应包含：${s}`);
  }
  // 不得出现浮点噪声
  assert.ok(!xml.includes("1.1999999999999993"), "不应出现未规整的浮点噪声");
});

test("docx：买卖加计文书渲染派生算式与法条", async () => {
  const r = calcSalesContractOverdueInterest({
    lprArr,
    principal: 50000,
    breachDate: "2024-06-15",
    startDate: "2024-06-15",
    endDate: "2024-09-14",
    surcharge: 0.5,
  });
  const st = buildSalesOverdueStatement({ result: r, meta: META }).statement;
  const xml = documentXml(await statementToDocxBuffer(st));
  for (const s of ["买卖合同逾期付款损失计算说明书", "5.175", "50%", "652.19", "第十八条", "3.45 × (1 + 0.5)"]) {
    assert.ok(xml.includes(s), `document.xml 应包含：${s}`);
  }
});

test("docx：还款冲抵文书渲染三表与冲抵顺序", async () => {
  const timeline = [
    { date: "2024-04-01", oneY: "4.0", fiveY: "4.2", source: "lpr" },
    { date: "2024-01-01", oneY: "3.65", fiveY: "4.0", source: "lpr" },
  ];
  const schedule = buildRepaymentRateSchedule({ timeline, lprY: "oneY", endDate: "2024-06-30" });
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
  const st = buildRepaymentStatement({ result: r, meta: META }).statement;
  const xml = documentXml(await statementToDocxBuffer(st));
  for (const s of [
    "分期还款冲抵计算说明书",
    "第五百六十一条",
    "费用 → 利息 → 主债务（本金）",
    "逐笔冲抵明细",
    "分段计息轨迹",
    "100,000.00",
  ]) {
    assert.ok(xml.includes(s), `document.xml 应包含：${s}`);
  }
});

test("docx：三费组合文书渲染三费分列、复利周期与反向核对", async () => {
  const schedule = [
    { effectiveDate: "2023-12-20", ratePct: 4, rateSourceDate: "2023-12-20", source: "lpr" },
  ];
  const r = calcPenaltyCompound({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
    rateSchedule: schedule,
    charge: { interest: true, penalty: true, compound: true },
    overdueStartDate: "2024-02-01",
  });
  const rec = reconcilePenaltyCompound({ result: r, meta: { reconciledAt: "2024-04-01" } });
  const st = buildPenaltyCompoundStatement({ result: r, reconcileReport: rec, meta: META }).statement;
  const buf = await statementToDocxBuffer(st);
  assert.ok(buf.length > 5000, "docx 体积应合理");
  const xml = documentXml(buf);
  for (const s of [
    "罚息、复利、正常利息组合计算说明书",
    "一、计算要素",
    "三费汇总",
    "逐切片计息轨迹",
    "按月结息周期与复利滚动",
    "反向核对",
    "说明与依据",
    "逾期起始日",
    "1.5",
    "反向核对通过",
    "不构成法律意见",
  ]) {
    assert.ok(xml.includes(s), `document.xml 应包含：${s}`);
  }
  assert.ok(buildStatementDocument(st));
});

test("docx：meta 全空时不渲染案件首部表与生成日期", async () => {
  const r = calcDoubleDebtInterest({ principal: 1000, startDate: "2024-01-01", endDate: "2024-01-31" });
  const st = buildDoubleDebtStatement({ result: r, meta: {} }).statement;
  const xml = documentXml(await statementToDocxBuffer(st));
  assert.ok(!xml.includes("申请人"), "无申请人时不应渲染首部表标签");
  assert.ok(!xml.includes("生成日期"), "无 generatedAt 时不应渲染生成日期");
});
test("docx：标准利息说明书经适配器导出，含合计/反向核对且不污染原模型", async () => {
  // 跨改革期基线：起息 2019-01-01、截止 2020-12-31、本金 10 万 → 731 天 / 8,227.95 元（6 段）
  const form = {
    total: 100000,
    startDate: "2019-01-01",
    endDate: "2020-12-31",
    rate: 1,
    lprY: "oneY",
    options: { convention: "ACT/365", includeEndDate: true, interestType: "simple" },
  };
  const result = calculateInterest({ lprArr: lprData, benchmarkArr: benchmarkData, form });
  assert.ok(result.ok, result.message);
  const built = buildInterestStatement({ result, form, meta: META });
  assert.ok(built.ok, built.message);
  const statement = built.statement;
  const segCountBefore = statement.segments.length;
  const totalBefore = statement.totals.totalInterest;

  const reconciled = reconcileInterest({
    result,
    statement,
    lprArr: lprData,
    benchmarkArr: benchmarkData,
    meta: { reconciledAt: "2024-07-01" },
  });
  const unified = adaptStandardStatement({ statement, reconcileReport: reconciled });
  const xml = documentXml(await statementToDocxBuffer(unified));

  for (const s of [
    "利息计算说明书",
    "一、计算要素",
    "二、分段计算明细",
    "三、说明与依据",
    "四、反向核对",
    "合计",
    "8,227.95",
    "731",
    "反向核对通过",
    "不构成法律意见",
    "张三",
    "李四",
    "（2024）京0105民初1234号",
  ]) {
    assert.ok(xml.includes(s), `document.xml 应包含：${s}`);
  }

  // 适配器零回归契约：不得改动原标准说明书模型
  assert.equal(statement.segments.length, segCountBefore, "原模型分段数不应被适配器改变");
  assert.equal(statement.totals.totalInterest, totalBefore, "原模型合计不应被适配器改变");
  assert.equal(statement.title, "利息计算说明书", "原模型标题不应被适配器改变");
});

test("docx：标准说明书数据版本附录（跨改革期含 LPR+基准两块）进入 document.xml", async () => {
  const form = {
    total: 100000,
    startDate: "2019-01-01",
    endDate: "2020-12-31",
    rate: 1,
    lprY: "oneY",
    options: { convention: "ACT/365", includeEndDate: true, interestType: "simple" },
  };
  const result = calculateInterest({ lprArr: lprData, benchmarkArr: benchmarkData, form });
  const metaWithDv = {
    ...META,
    dataVersion: buildRateDataVersion({ lprArr: lprData, benchmarkArr: benchmarkData }),
  };
  const built = buildInterestStatement({ result, form, meta: metaWithDv });
  const statement = built.statement;
  assert.ok(statement.dataVersion, "标准模型应挂 dataVersion 附录");

  const unified = adaptStandardStatement({
    statement,
    reconcileReport: reconcileInterest({ result, statement, lprArr: lprData, benchmarkArr: benchmarkData, meta: {} }),
  });
  const xml = documentXml(await statementToDocxBuffer(unified));

  // 截止日动态取自真实数据集，避免硬编码报价条数/日期
  const lprLatest = lprData.map((r) => r.date).sort().at(-1);
  const benchLatest = benchmarkData.map((r) => r.date).sort().at(-1);
  for (const s of [
    "附：利率数据版本与来源",
    "LPR 数据版本",
    "央行基准利率数据版本",
    "FNV1A32:",
    `截至 ${lprLatest}`,
    `截至 ${benchLatest}`,
  ]) {
    assert.ok(xml.includes(s), `document.xml 应包含：${s}`);
  }
});

test("docx：加倍债务数据版本附录为不引用报价数据声明；未注入时无附录", async () => {
  const metaWithDv = {
    ...META,
    dataVersion: buildRateDataVersion({ lprArr, benchmarkArr: benchmarkData }),
  };
  const r = calcDoubleDebtInterest({ principal: 100000, startDate: "2024-01-01", endDate: "2024-03-31" });
  const xml = documentXml(
    await statementToDocxBuffer(buildDoubleDebtStatement({ result: r, meta: metaWithDv }).statement)
  );
  for (const s of ["附：利率数据版本与来源", "不引用 LPR 或央行贷款基准利率报价数据"]) {
    assert.ok(xml.includes(s), `document.xml 应包含：${s}`);
  }

  // 门控：无 dataVersion 时 docx 不得出现附录标题
  const xmlNoDv = documentXml(
    await statementToDocxBuffer(buildDoubleDebtStatement({ result: r, meta: META }).statement)
  );
  assert.ok(!xmlNoDv.includes("附：利率数据版本与来源"), "未注入数据版本时不应渲染附录");
});
