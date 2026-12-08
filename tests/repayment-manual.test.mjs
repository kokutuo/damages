/**
 * 阶段 B：手动还款分段引擎单元测试（node:test，零第三方依赖）。
 * 运行：npm test
 *
 * 口径要点：仅还本金递减剩余本金并切分段；其余三分量只抵减对应应计项；
 * 不做第五百六十一条自动冲抵、不校验分量之和；天数严格守恒。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calcManualRepayment,
  buildRepaymentRateSchedule,
  buildSegments,
  MANUAL_REPAYMENT_COMPONENTS,
  RATE_MODE,
} from "../src/engine/index.js";

const EPS = 1e-9;
const approx = (a, b) => Math.abs(a - b) < EPS;

// 恒定 4% 利率时间表（首项生效日早于起息日），ACT/365 下手算清晰
const flatSchedule = [
  { effectiveDate: "2023-12-20", ratePct: 4, rateSourceDate: "2023-12-20", source: "lpr" },
];

const baseParams = {
  principal: 100000,
  startDate: "2024-01-01",
  endDate: "2024-03-31", // 闰年，含截止日共 91 天
  rateSchedule: flatSchedule,
};

const calc = (overrides = {}) =>
  calcManualRepayment({ ...baseParams, ...overrides });

test("MANUAL_REPAYMENT_COMPONENTS：四个分量字段固定且顺序稳定", () => {
  assert.deepEqual(MANUAL_REPAYMENT_COMPONENTS, [
    "payPrincipal",
    "payInterest",
    "payPenalty",
    "payCompound",
  ]);
});

test("无还款：单本金全程计息，天数 91 守恒，利息手算一致", () => {
  const r = calc();
  assert.equal(r.ok, true);
  assert.equal(r.periods.length, 1);
  assert.equal(r.summary.totalDays, 91);
  assert.equal(
    r.periods.reduce((s, x) => s + x.days, 0),
    91
  );
  const expected = (100000 * 91 * 4) / 365 / 100;
  assert.ok(approx(r.summary.accruedNormalInterest, expected));
  assert.ok(approx(Number(r.summary.accruedNormalInterest.toFixed(2)), 997.26));
  assert.equal(r.summary.principalOutstanding, 100000);
  assert.equal(r.summary.paymentCount, 0);
});

test("无还款与标准 buildSegments（倍率1、同利率）总利息逐分一致", () => {
  const manual = calc();
  const std = buildSegments({
    lprArr: [{ date: "2023-12-20", oneY: "4", fiveY: "4.5" }],
    total: 100000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
    rate: 1,
    lprY: "oneY",
    options: { convention: "ACT/365", includeEndDate: true },
  });
  assert.equal(std.ok, true);
  assert.ok(
    approx(manual.summary.accruedNormalInterest, std.trace.totalInterest),
    `手动 ${manual.summary.accruedNormalInterest} vs 标准 ${std.trace.totalInterest}`
  );
});

test("单次还本金：还款日切两段，期初本金 100000→70000，剩余本金正确", () => {
  const r = calc({
    repayments: [{ date: "2024-01-31", payPrincipal: 30000 }],
  });
  assert.equal(r.ok, true);
  assert.equal(r.periods.length, 2);
  // [1/1,1/31) 半开 30 天；[1/31,3/31] 含尾 61 天；30+61=91
  assert.deepEqual(r.periods.map((p) => p.days), [30, 61]);
  assert.deepEqual(
    r.periods.map((p) => p.beginningPrincipal),
    [100000, 70000]
  );
  const i1 = (100000 * 30 * 4) / 365 / 100;
  const i2 = (70000 * 61 * 4) / 365 / 100;
  assert.ok(approx(r.periods[0].interest, i1));
  assert.ok(approx(r.periods[1].interest, i2));
  assert.ok(approx(r.summary.accruedNormalInterest, i1 + i2));
  assert.equal(r.summary.principalOutstanding, 70000);
  assert.equal(r.summary.paidPrincipal, 30000);
  assert.deepEqual(
    r.payments.map((p) => [p.principalBefore, p.principalAfter]),
    [[100000, 70000]]
  );
});

test("多次还本金：本金逐档递减，三段天数守恒 30+29+32=91", () => {
  const r = calc({
    repayments: [
      { date: "2024-01-31", payPrincipal: 30000 },
      { date: "2024-02-29", payPrincipal: 20000 },
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(r.periods.length, 3);
  assert.deepEqual(r.periods.map((p) => p.days), [30, 29, 32]);
  assert.deepEqual(
    r.periods.map((p) => p.beginningPrincipal),
    [100000, 70000, 50000]
  );
  assert.equal(r.summary.principalOutstanding, 50000);
  assert.equal(r.summary.paidPrincipal, 50000);
  assert.equal(r.summary.totalDays, 91);
});

test("四分量独立：仅本金影响计息，还利息抵减未付余额，其余分量如实累计", () => {
  const r = calc({
    repayments: [
      {
        date: "2024-01-31",
        payPrincipal: 30000,
        payInterest: 100,
        payPenalty: 50,
        payCompound: 20,
      },
    ],
  });
  assert.equal(r.ok, true);
  // 应计正常利息与只还本金时完全相同（非本金分量不改基数）
  const principalOnly = calc({
    repayments: [{ date: "2024-01-31", payPrincipal: 30000 }],
  });
  assert.ok(
    approx(r.summary.accruedNormalInterest, principalOnly.summary.accruedNormalInterest)
  );
  assert.equal(r.summary.paidPrincipal, 30000);
  assert.equal(r.summary.paidInterest, 100);
  assert.equal(r.summary.paidPenalty, 50);
  assert.equal(r.summary.paidCompound, 20);
  assert.equal(r.summary.totalRepaid, 30170);
  assert.equal(r.summary.principalOutstanding, 70000);
  assert.ok(
    approx(
      r.summary.interestOutstanding,
      r.summary.accruedNormalInterest - 100
    )
  );
});

test("分量缺省（null/undefined/空串）按 0，不报错", () => {
  const r = calc({
    repayments: [
      { date: "2024-01-31", payPrincipal: 10000, payInterest: null, payPenalty: "", payCompound: undefined },
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(r.summary.paidPrincipal, 10000);
  assert.equal(r.summary.paidInterest, 0);
  assert.equal(r.summary.paidPenalty, 0);
  assert.equal(r.summary.paidCompound, 0);
  assert.equal(r.summary.principalOutstanding, 90000);
});

test("还本金超额：单笔超过剩余本金被拦截", () => {
  const r = calc({
    repayments: [{ date: "2024-01-31", payPrincipal: 120000 }],
  });
  assert.equal(r.ok, false);
  assert.equal(r.code, "REPAYMENT_EXCEEDS_PRINCIPAL");
});

test("还本金超额：累计超过初始本金在第二笔被拦截，杜绝负本金", () => {
  const r = calc({
    repayments: [
      { date: "2024-01-31", payPrincipal: 60000 },
      { date: "2024-02-29", payPrincipal: 50000 }, // 累计 110000 > 100000
    ],
  });
  assert.equal(r.ok, false);
  assert.equal(r.code, "REPAYMENT_EXCEEDS_PRINCIPAL");
});

test("全额还清本金：剩余本金为 0，尾段利息为 0", () => {
  const r = calc({
    repayments: [{ date: "2024-01-31", payPrincipal: 100000 }],
  });
  assert.equal(r.ok, true);
  assert.equal(r.summary.principalOutstanding, 0);
  assert.equal(r.periods[1].beginningPrincipal, 0);
  assert.equal(r.periods[1].interest, 0);
});

test("坏数据：负分量/非数值/日期越界/乱序分别返回 INVALID_REPAYMENT", () => {
  const neg = calc({ repayments: [{ date: "2024-01-31", payPrincipal: -1 }] });
  assert.equal(neg.ok, false);
  assert.equal(neg.code, "INVALID_REPAYMENT");

  const nan = calc({ repayments: [{ date: "2024-01-31", payInterest: "abc" }] });
  assert.equal(nan.ok, false);
  assert.equal(nan.code, "INVALID_REPAYMENT");

  const outRange = calc({ repayments: [{ date: "2024-04-30", payPrincipal: 1 }] });
  assert.equal(outRange.ok, false);
  assert.equal(outRange.code, "INVALID_REPAYMENT");

  const unsorted = calc({
    repayments: [
      { date: "2024-02-29", payPrincipal: 1 },
      { date: "2024-01-31", payPrincipal: 1 },
    ],
  });
  assert.equal(unsorted.ok, false);
  assert.equal(unsorted.code, "INVALID_REPAYMENT");

  const noDate = calc({ repayments: [{ payPrincipal: 1 }] });
  assert.equal(noDate.ok, false);
  assert.equal(noDate.code, "INVALID_REPAYMENT");
});

test("坏数据：本金/日期/利率时间表/起息利率缺失各自返回明确 code", () => {
  assert.equal(calc({ principal: 0 }).code, "INVALID_PRINCIPAL");
  assert.equal(calc({ startDate: "" }).code, "MISSING_DATE");
  assert.equal(
    calc({ startDate: "2024-03-31", endDate: "2024-01-01" }).code,
    "DATE_ORDER_INVALID"
  );
  assert.equal(calc({ rateSchedule: [] }).code, "INVALID_RATE_SCHEDULE");
  assert.equal(
    calc({ rateSchedule: [{ effectiveDate: "2024-02-01", ratePct: 4 }] }).code,
    "NO_INITIAL_RATE"
  );
  assert.equal(
    calc({ options: { convention: "ACT/999" } }).code,
    "INVALID_DAY_CONVENTION"
  );
});

test("还款日与调息日重叠：当日起新利率与新本金同时生效，天数仍守恒", () => {
  const schedule = [
    { effectiveDate: "2024-01-01", ratePct: 4, source: "lpr" },
    { effectiveDate: "2024-02-01", ratePct: 5, source: "lpr" },
  ];
  const r = calc({
    rateSchedule: schedule,
    repayments: [{ date: "2024-02-01", payPrincipal: 30000 }],
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.periods.map((p) => p.days), [31, 60]); // 31+60=91
  assert.deepEqual(
    r.periods.map((p) => p.ratePct),
    [4, 5]
  );
  assert.deepEqual(
    r.periods.map((p) => p.beginningPrincipal),
    [100000, 70000]
  );
  const expected = (100000 * 31 * 4) / 365 / 100 + (70000 * 60 * 5) / 365 / 100;
  assert.ok(approx(r.summary.accruedNormalInterest, expected));
});

test("同日两笔还款：中间零天区间，本金连续递减，总天数守恒", () => {
  const r = calc({
    repayments: [
      { date: "2024-01-31", payPrincipal: 30000 },
      { date: "2024-01-31", payPrincipal: 20000 },
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(r.payments.length, 2);
  assert.deepEqual(
    r.payments.map((p) => p.principalAfter),
    [70000, 50000]
  );
  assert.equal(r.summary.principalOutstanding, 50000);
  assert.equal(r.summary.totalDays, 91);
});

test("还款日恰为截止日（含截止日）：尾段零天，总天数扣减 1 守恒", () => {
  const r = calc({
    repayments: [{ date: "2024-03-31", payPrincipal: 30000 }],
  });
  assert.equal(r.ok, true);
  assert.equal(r.summary.totalDays, 90); // 半开 [1/1,3/31)=90，尾段为空
  assert.equal(r.summary.principalOutstanding, 70000);
  const expected = (100000 * 90 * 4) / 365 / 100;
  assert.ok(approx(r.summary.accruedNormalInterest, expected));
});

test("算头不算尾：无还款总天数 90，利息按 90 天计", () => {
  const r = calc({ options: { includeEndDate: false } });
  assert.equal(r.ok, true);
  assert.equal(r.summary.totalDays, 90);
  const expected = (100000 * 90 * 4) / 365 / 100;
  assert.ok(approx(r.summary.accruedNormalInterest, expected));
});

test("spread 利率时间表集成：ratePct 已含加点，引擎按执行利率计息", () => {
  // 报价 3.5% + 50BP → 执行 4.0%，与 flatSchedule(4%) 无还款结果一致
  const schedule = buildRepaymentRateSchedule({
    timeline: [{ date: "2023-12-20", oneY: "3.5", fiveY: "4.0" }],
    lprY: "oneY",
    endDate: "2024-03-31",
    rateMode: RATE_MODE.SPREAD,
    spreadBp: 50,
  });
  assert.equal(schedule[0].ratePct, 4);
  const spread = calc({ rateSchedule: schedule });
  const flat = calc();
  assert.ok(
    approx(spread.summary.accruedNormalInterest, flat.summary.accruedNormalInterest)
  );
});

test("trace 标识手动还款模型并记录分量与公式", () => {
  const r = calc({
    repayments: [{ date: "2024-01-31", payPrincipal: 10000 }],
  });
  assert.equal(r.trace.kind, "manual_repayment");
  assert.equal(r.trace.paymentCount, 1);
  assert.deepEqual(r.trace.components, MANUAL_REPAYMENT_COMPONENTS);
  assert.ok(r.trace.formula.includes("期初剩余本金"));
});
