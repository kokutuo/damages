/**
 * 还款冲抵引擎单元测试（Node 内置 node:test）。
 * 覆盖：《民法典》561 条 费用→利息→本金 冲抵顺序、本金递减后续计息、
 * 分段利率、多笔还款、溢缴、留尾、天数/资金守恒与全部错误码。
 * 运行：npm test
 *
 * 全部使用合成利率时间表，不依赖 lpr.json 的报价条数，避免数据自动更新导致脆弱。
 * 3.65% 年化在 ACT/365 下恰好为每万元每天 1 元（100000 × 3.65/365/100 = 10），便于手算。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calcRepaymentAllocation,
  allocatePayment,
  buildRepaymentRateSchedule,
  ALLOCATION_ORDER,
  REPAYMENT_BASIS,
} from "../src/engine/index.js";

const EPS = 1e-6;
const approx = (a, b) => Math.abs(a - b) < EPS;
const fixed = (x) => Number(x.toFixed(6));
const flat = [{ effectiveDate: "2024-01-01", ratePct: 3.65 }];

// ---------- 常量与法律依据 ----------
test("常量: 冲抵顺序为 费用→利息→本金，法律依据指向民法典 561 条", () => {
  assert.deepEqual([...ALLOCATION_ORDER], ["expense", "interest", "principal"]);
  assert.ok(REPAYMENT_BASIS.includes("第五百六十一条"));
});

// ---------- allocatePayment 纯函数 ----------
test("allocatePayment: 按 费用→利息→本金 顺序分配，且不修改入参余额", () => {
  const balances = { expense: 500, interest: 900, principal: 100000 };
  const snapshot = { ...balances };
  const r = allocatePayment(2000, balances);
  assert.equal(r.toExpense, 500);
  assert.equal(r.toInterest, 900);
  assert.equal(r.toPrincipal, 600);
  assert.equal(r.overpayment, 0);
  assert.deepEqual(r.balanceAfter, { expense: 0, interest: 0, principal: 99400 });
  assert.deepEqual(balances, snapshot); // 入参不被改写
});

test("allocatePayment: 还款超过全部债务时本金清零，差额计入溢缴而非负本金", () => {
  const r = allocatePayment(5000, { expense: 0, interest: 1.4, principal: 1000 });
  assert.equal(r.toExpense, 0);
  assert.ok(approx(r.toInterest, 1.4));
  assert.equal(r.toPrincipal, 1000);
  assert.ok(approx(r.overpayment, 3998.6));
  assert.equal(r.balanceAfter.principal, 0);
});

test("allocatePayment: 无费用无利息时全部冲本金", () => {
  const r = allocatePayment(800, { expense: 0, interest: 0, principal: 5000 });
  assert.equal(r.toPrincipal, 800);
  assert.equal(r.balanceAfter.principal, 4200);
});

// ---------- 无还款：退化为普通分段计息 ----------
test("无还款: 单一固定利率退化为普通计息（2024 Q1 共 91 天）", () => {
  const r = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
    rateSchedule: [{ effectiveDate: "2024-01-01", ratePct: 3.45 }],
    repayments: [],
  });
  assert.equal(r.ok, true);
  assert.equal(r.periods.length, 1);
  assert.equal(r.periods[0].days, 91);
  assert.ok(approx(r.summary.totalInterestAccrued, (100000 * 91 * 3.45) / 365 / 100));
  assert.equal(r.summary.principalOutstanding, 100000);
  assert.equal(r.summary.totalRepaid, 0);
  assert.equal(r.trace.kind, "repayment_allocation");
  assert.ok(r.trace.legalBasis.includes("第五百六十一条"));
});

// ---------- 冲抵顺序 + 本金递减后续计息 ----------
test("单笔还款: 先费用、再利息、余额冲本金，次日起按剩余本金计息且天数守恒", () => {
  const r = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
    rateSchedule: flat,
    repayments: [{ date: "2024-03-31", amount: 2000 }],
    expenses: [{ date: "2024-02-01", amount: 500 }],
  });
  // 半开 [01-01,03-31) = 90 天，利息 900；还款 2000 = 500 费用 + 900 利息 + 600 本金
  const a = r.allocations[0];
  assert.equal(a.toExpense, 500);
  assert.equal(a.toInterest, 900);
  assert.equal(a.toPrincipal, 600);
  assert.equal(a.balanceAfter.principal, 99400);
  // 尾段 [03-31,06-30] 含尾 92 天，按 99400 本金：99400 × 92 × 0.0001
  assert.deepEqual(r.periods.map((p) => p.days), [90, 92]);
  assert.equal(
    r.periods.reduce((s, p) => s + p.days, 0),
    182
  );
  assert.ok(approx(r.summary.interestOutstanding, 99400 * 92 * 0.0001));
  assert.ok(approx(r.summary.totalInterestAccrued, 900 + 99400 * 92 * 0.0001));
  assert.equal(r.summary.principalOutstanding, 99400);
  assert.equal(r.summary.expenseOutstanding, 0);
  assert.equal(r.summary.totalOverpayment, 0);
});

// ---------- 多笔还款 ----------
test("多笔还款: 第二笔按递减本金计息，全程天数与资金双向守恒", () => {
  const r = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
    rateSchedule: flat,
    repayments: [
      { date: "2024-02-01", amount: 1000 },
      { date: "2024-03-01", amount: 1000 },
    ],
  });
  assert.equal(r.allocations.length, 2);
  // 第 1 笔：31 天利息 310，本金还 690，余 99310
  assert.ok(approx(r.allocations[0].toInterest, 310));
  assert.ok(approx(r.allocations[0].toPrincipal, 690));
  assert.ok(approx(r.allocations[0].balanceAfter.principal, 99310));
  // 第 2 笔：29 天 × 99310 × 0.0001 = 287.999
  assert.ok(approx(r.allocations[1].toInterest, 99310 * 29 * 0.0001));
  assert.ok(
    approx(r.allocations[1].balanceAfter.principal, 99310 - (1000 - 99310 * 29 * 0.0001))
  );
  // 天数守恒 31 + 29 + 尾段 122 = 182
  assert.equal(
    r.periods.reduce((s, p) => s + p.days, 0),
    182
  );
  // 利息守恒：计提总额 = 已清偿 + 未付
  assert.ok(
    approx(
      r.summary.totalInterestAccrued,
      r.summary.interestSettled + r.summary.interestOutstanding
    )
  );
  // 资金守恒：还款总额 = 费用 + 利息 + 本金 + 溢缴
  assert.ok(
    approx(
      r.summary.totalRepaid,
      r.summary.expenseSettled +
        r.summary.interestSettled +
        r.summary.principalSettled +
        r.summary.totalOverpayment
    )
  );
});

// ---------- 分段利率 ----------
test("分段利率: 调息日切分计息子区间，跨段天数守恒 182", () => {
  const r = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
    rateSchedule: [
      { effectiveDate: "2024-01-01", ratePct: 3.65, rateSourceDate: "2023-12-20", source: "lpr" },
      { effectiveDate: "2024-04-01", ratePct: 4.0, rateSourceDate: "2024-03-20", source: "lpr" },
    ],
    repayments: [],
  });
  assert.deepEqual(r.periods.map((p) => p.ratePct), [3.65, 4.0]);
  assert.deepEqual(r.periods.map((p) => p.days), [91, 91]);
  assert.equal(
    r.periods.reduce((s, p) => s + p.days, 0),
    182
  );
  // 利率来源透传到 trace 子区间
  assert.equal(r.periods[0].rateSourceDate, "2023-12-20");
  assert.equal(r.periods[1].source, "lpr");
  const expectInterest = 100000 * 91 * 3.65 / 365 / 100 + 100000 * 91 * 4.0 / 365 / 100;
  assert.ok(approx(r.summary.totalInterestAccrued, expectInterest));
});

// ---------- 算头不算尾 ----------
test("includeEndDate=false: 整段少计一天（91 → 90），惯例透传 trace", () => {
  const r = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
    rateSchedule: [{ effectiveDate: "2024-01-01", ratePct: 3.45 }],
    repayments: [],
    options: { includeEndDate: false },
  });
  assert.equal(r.periods[0].days, 90);
  assert.equal(r.trace.includeEndDate, false);
});

// ---------- 还款不足，费用与利息留尾 ----------
test("还款不足以覆盖费用: 费用与利息留尾，本金不动，后续利息继续累计", () => {
  const r = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
    rateSchedule: flat,
    repayments: [{ date: "2024-03-31", amount: 100 }],
    expenses: [{ date: "2024-02-01", amount: 500 }],
  });
  const a = r.allocations[0];
  assert.equal(a.toExpense, 100);
  assert.equal(a.toInterest, 0);
  assert.equal(a.toPrincipal, 0);
  assert.equal(r.summary.expenseOutstanding, 400);
  assert.equal(r.summary.principalOutstanding, 100000);
  // 前段 90 天利息 900 未付 + 尾段 92 天 920 = 1820
  assert.ok(approx(r.summary.interestOutstanding, 1820));
  assert.equal(r.summary.expenseSettled, 100);
});

// ---------- 费用发生在最后还款日之后 ----------
test("费用晚于最后还款日: 计入未付费用而非丢失", () => {
  const r = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
    rateSchedule: flat,
    repayments: [{ date: "2024-02-01", amount: 1000 }],
    expenses: [{ date: "2024-05-01", amount: 800 }],
  });
  assert.equal(r.summary.totalExpense, 800);
  assert.equal(r.summary.expenseOutstanding, 800);
  assert.equal(r.summary.expenseSettled, 0);
});

// ---------- 30/360 惯例可运行且分母为 360 ----------
test("30/360 惯例: 正常计算并在 trace 标注，年化分母取 360", () => {
  const r = calcRepaymentAllocation({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-06-30",
    rateSchedule: [{ effectiveDate: "2024-01-01", ratePct: 3.6 }],
    repayments: [],
    options: { convention: "30/360" },
  });
  assert.equal(r.ok, true);
  assert.equal(r.trace.convention, "30/360");
  // NASD 30/360：半年 = 6×30 = 180 天（含尾）；利息 = 100000 × 180 × 3.6 / 360 / 100
  const days = r.periods.reduce((s, p) => s + p.days, 0);
  assert.equal(days, 180);
  assert.ok(approx(r.summary.totalInterestAccrued, (100000 * 180 * 3.6) / 360 / 100));
});

// ---------- 错误码 ----------
test("错误码: 本金/日期/惯例/利率表/还款各类非法输入被拦截", () => {
  const base = {
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
    rateSchedule: [{ effectiveDate: "2024-01-01", ratePct: 3.65 }],
    repayments: [],
  };
  const code = (over) => calcRepaymentAllocation({ ...base, ...over }).code;

  assert.equal(code({ principal: 0 }), "INVALID_PRINCIPAL");
  assert.equal(code({ principal: "abc" }), "INVALID_PRINCIPAL");
  assert.equal(code({ startDate: "" }), "MISSING_DATE");
  assert.equal(code({ startDate: "2024-04-01" }), "DATE_ORDER_INVALID");
  assert.equal(code({ options: { convention: "BAD" } }), "INVALID_DAY_CONVENTION");

  assert.equal(code({ rateSchedule: [] }), "INVALID_RATE_SCHEDULE");
  assert.equal(
    code({ rateSchedule: [{ effectiveDate: "2024-01-01", ratePct: 0 }] }),
    "INVALID_RATE_SCHEDULE"
  );
  assert.equal(
    code({
      rateSchedule: [
        { effectiveDate: "2024-02-01", ratePct: 3 },
        { effectiveDate: "2024-01-01", ratePct: 3 },
      ],
    }),
    "INVALID_RATE_SCHEDULE"
  );
  assert.equal(
    code({ rateSchedule: [{ effectiveDate: "2024-01-02", ratePct: 3 }] }),
    "NO_INITIAL_RATE"
  );

  assert.equal(
    code({ repayments: [{ date: "2024-02-15", amount: -5 }] }),
    "INVALID_REPAYMENT"
  );
  assert.equal(
    code({ repayments: [{ date: "2024-04-15", amount: 100 }] }),
    "INVALID_REPAYMENT"
  ); // 越界
  assert.equal(
    code({
      repayments: [
        { date: "2024-03-01", amount: 100 },
        { date: "2024-02-01", amount: 100 },
      ],
    }),
    "INVALID_REPAYMENT"
  ); // 乱序

  assert.equal(
    code({ expenses: [{ date: "2024-02-01", amount: 0 }] }),
    "INVALID_EXPENSE"
  );
});

test("错误结果不包含 ok:true 与业务字段", () => {
  const r = calcRepaymentAllocation({
    principal: -1,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
    rateSchedule: flat,
    repayments: [],
  });
  assert.equal(r.ok, false);
  assert.ok(r.code && r.message);
  assert.equal(r.periods, undefined);
});

// 防止 number 工具被误用位运算的回归：金额结果为有限数且无 NaN
test("回归: 所有金额字段均为有限数（无 NaN/Infinity）", () => {
  const r = calcRepaymentAllocation({
    principal: 123456.78,
    startDate: "2024-01-01",
    endDate: "2024-12-31",
    rateSchedule: [
      { effectiveDate: "2024-01-01", ratePct: 3.45 },
      { effectiveDate: "2024-07-01", ratePct: 3.0 },
    ],
    repayments: [
      { date: "2024-03-31", amount: 20000 },
      { date: "2024-09-30", amount: 30000 },
    ],
    expenses: [{ date: "2024-05-01", amount: 1200 }],
  });
  assert.equal(r.ok, true);
  const nums = [
    ...r.periods.map((p) => p.interest),
    ...r.allocations.flatMap((a) => [a.toExpense, a.toInterest, a.toPrincipal, a.overpayment]),
    ...Object.values(r.summary).filter((v) => typeof v === "number"),
  ];
  assert.ok(nums.every((n) => Number.isFinite(n)));
  assert.ok(fixed(r.summary.principalOutstanding) >= 0);
});

// ---------- buildRepaymentRateSchedule 适配器 ----------
test("适配器: 倒序时间线转为升序 rateSchedule，过滤晚于截止日的报价并透传来源", () => {
  const timeline = [
    { date: "2024-06-20", oneY: "3.35", fiveY: "3.85", source: "lpr" },
    { date: "2024-02-20", oneY: "3.45", fiveY: "3.95", source: "lpr" },
    { date: "2015-10-24", oneY: "4.35", fiveY: "4.90", source: "benchmark" },
  ];
  const sched = buildRepaymentRateSchedule({
    timeline,
    lprY: "oneY",
    endDate: "2024-05-31",
  });
  // 2024-06-20 晚于截止日被剔除；剩余按生效日升序
  assert.deepEqual(sched.map((s) => s.effectiveDate), ["2015-10-24", "2024-02-20"]);
  assert.equal(sched[1].ratePct, 3.45);
  assert.equal(sched[1].rateSourceDate, "2024-02-20");
  assert.equal(sched[0].source, "benchmark");
});

test("适配器: 支持 fiveY 档次与倍率，倍率非法时回退为 1", () => {
  const timeline = [{ date: "2024-01-20", oneY: "3.45", fiveY: "4.0", source: "lpr" }];
  const five = buildRepaymentRateSchedule({
    timeline,
    lprY: "fiveY",
    endDate: "2024-12-31",
    multiplier: 2,
  });
  assert.ok(approx(five[0].ratePct, 8.0)); // 4.0 × 2
  const fallback = buildRepaymentRateSchedule({
    timeline,
    endDate: "2024-12-31",
    multiplier: 0,
  });
  assert.ok(approx(fallback[0].ratePct, 3.45)); // 默认 oneY、倍率回退 1
});

test("适配器: 不修改入参时间线，空输入返回空数组", () => {
  const timeline = [{ date: "2024-01-20", oneY: "3.45", fiveY: "4.0" }];
  const snapshot = JSON.parse(JSON.stringify(timeline));
  buildRepaymentRateSchedule({ timeline, endDate: "2024-12-31" });
  assert.deepEqual(timeline, snapshot);
  assert.deepEqual(buildRepaymentRateSchedule({ timeline: [], endDate: "2024-12-31" }), []);
});

test("适配器: 产出的 rateSchedule 可直接驱动还款冲抵（端到端串联）", () => {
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
    repayments: [],
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.periods.map((p) => p.ratePct), [3.65, 4.0]);
});
