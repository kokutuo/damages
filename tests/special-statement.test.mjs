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
  buildDoubleDebtStatement,
  buildLprCapStatement,
  buildSalesOverdueStatement,
  buildRepaymentStatement,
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

function formatCheck(n) {
  // 与 formatMoney 同口径的千分位两位小数，用于断言文本存在
  const fixed = Number(n).toFixed(2);
  const [i, d] = fixed.split(".");
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${d}`;
}
