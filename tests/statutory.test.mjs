/**
 * 法定专项计息引擎单元测试（Node 内置 node:test）。
 * 覆盖：迟延履行加倍部分债务利息、四倍 LPR 上限、买卖合同逾期加计。
 * 运行：npm test
 *
 * 说明：四倍 LPR / 买卖加计依赖真实 lpr.json 的历史报价；
 * 历史月份利率不会被更新脚本改写，故可硬编码断言（与 benchmark.test.mjs 同策略）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  calcDoubleDebtInterest,
  getLprFourTimesCap,
  calcLprCapInterest,
  evaluatePrivateLendingRate,
  calcSalesContractOverdueInterest,
  DOUBLE_DEBT_DAILY_RATE,
  DOUBLE_DEBT_ANNUAL_RATE_PCT,
  LPR_CAP_MULTIPLIER,
  SALES_SURCHARGE_MIN,
  SALES_SURCHARGE_MAX,
  DEFAULT_SALES_SURCHARGE,
  LEGAL_BASIS,
} from "../src/engine/index.js";

const LPR = JSON.parse(
  readFileSync(new URL("../src/assets/lpr.json", import.meta.url), "utf8")
);
const EPS = 1e-9;
const approx = (a, b) => Math.abs(a - b) < EPS;

// ---------- 常量与法律依据 ----------
test("常量: 加倍日利率 0.000175、年化 6.3875%、四倍与加计区间正确", () => {
  assert.equal(DOUBLE_DEBT_DAILY_RATE, 0.000175);
  assert.equal(DOUBLE_DEBT_ANNUAL_RATE_PCT, 6.3875);
  assert.equal(LPR_CAP_MULTIPLIER, 4);
  assert.equal(SALES_SURCHARGE_MIN, 0.3);
  assert.equal(SALES_SURCHARGE_MAX, 0.5);
  assert.equal(DEFAULT_SALES_SURCHARGE, 0.5);
  for (const text of Object.values(LEGAL_BASIS)) {
    assert.ok(typeof text === "string" && text.length > 10);
  }
});

// ---------- 加倍部分债务利息 ----------
test("加倍利息: 本金×日万分之一点七五×含尾天数（2024 Q1 共 91 天）", () => {
  const r = calcDoubleDebtInterest({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
  });
  assert.equal(r.ok, true);
  assert.equal(r.days, 91);
  assert.equal(r.dailyRate, 0.000175);
  assert.equal(r.annualRatePct, 6.3875);
  assert.ok(approx(r.interest, 1592.5)); // 100000 × 0.000175 × 91
  assert.equal(r.formula, "100000 × 0.000175 × 91");
  assert.equal(r.trace.kind, "double_debt");
  assert.ok(r.legalBasis.includes("法释〔2014〕8号"));
});

test("加倍利息: 算头不算尾少计 1 天（90 天）", () => {
  const r = calcDoubleDebtInterest({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
    options: { includeEndDate: false },
  });
  assert.equal(r.days, 90);
  assert.ok(approx(r.interest, 1575));
});

test("加倍利息: 30/360 惯例改变天数（闰年 1-2 月，30/360 为 59 天，ACT 为 60 天）", () => {
  const r = calcDoubleDebtInterest({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-02-29",
    options: { convention: "30/360" },
  });
  assert.equal(r.days, 59);
  assert.ok(approx(r.interest, 1032.5)); // 100000 × 0.000175 × 59
  // 同区间 ACT/365 按实际自然日含尾为 60 天，形成对照
  const act = calcDoubleDebtInterest({
    principal: 100000,
    startDate: "2024-01-01",
    endDate: "2024-02-29",
  });
  assert.equal(act.days, 60);
});

test("加倍利息: 参数校验错误码", () => {
  assert.equal(
    calcDoubleDebtInterest({ principal: 0, startDate: "2024-01-01", endDate: "2024-02-01" }).code,
    "INVALID_PRINCIPAL"
  );
  assert.equal(
    calcDoubleDebtInterest({ principal: -1, startDate: "2024-01-01", endDate: "2024-02-01" }).code,
    "INVALID_PRINCIPAL"
  );
  assert.equal(
    calcDoubleDebtInterest({ principal: 100, startDate: "", endDate: "" }).code,
    "MISSING_DATE"
  );
  assert.equal(
    calcDoubleDebtInterest({ principal: 100, startDate: "2024-03-01", endDate: "2024-01-01" }).code,
    "DATE_ORDER_INVALID"
  );
  assert.equal(
    calcDoubleDebtInterest({
      principal: 100,
      startDate: "2024-01-01",
      endDate: "2024-02-01",
      options: { convention: "BAD" },
    }).code,
    "INVALID_DAY_CONVENTION"
  );
});

// ---------- 四倍 LPR 司法保护上限 ----------
test("四倍上限: 合同成立日 2024-01-15 锚定 2023-12-20 一年期 LPR 3.45 → 13.8%", () => {
  const cap = getLprFourTimesCap(LPR, "2024-01-15");
  assert.equal(cap.ok, true);
  assert.equal(cap.sourceDate, "2023-12-20");
  assert.equal(cap.oneYearLpr, "3.45");
  assert.ok(approx(cap.capRatePct, 13.8));
  assert.equal(cap.multiplier, 4);
  assert.ok(cap.legalBasis.includes("民间借贷"));
});

test("四倍上限计息: 按固定上限 13.8% 对整段计息（182 天）", () => {
  const r = calcLprCapInterest({
    lprArr: LPR,
    contractDate: "2024-01-15",
    principal: 100000,
    startDate: "2024-02-01",
    endDate: "2024-07-31",
  });
  assert.equal(r.ok, true);
  assert.equal(r.days, 182);
  assert.ok(approx(r.capRatePct, 13.8));
  // 100000 × 182 × 13.8 / 365 / 100
  assert.ok(approx(r.interest, 6881.095890410959));
  assert.equal(r.formula, "100000 × 182 × 13.8 / 365 / 100");
  assert.equal(r.trace.kind, "lpr_cap");
});

test("超限判定: 约定 15% 超限、13% 与恰好 13.8% 均受保护", () => {
  const over = evaluatePrivateLendingRate({
    lprArr: LPR,
    contractDate: "2024-01-15",
    agreedAnnualRatePct: 15,
  });
  assert.equal(over.withinCap, false);
  assert.ok(approx(over.excessRatePct, 1.2));

  const under = evaluatePrivateLendingRate({
    lprArr: LPR,
    contractDate: "2024-01-15",
    agreedAnnualRatePct: 13,
  });
  assert.equal(under.withinCap, true);
  assert.equal(under.excessRatePct, 0);

  const atCap = evaluatePrivateLendingRate({
    lprArr: LPR,
    contractDate: "2024-01-15",
    agreedAnnualRatePct: 13.8,
  });
  assert.equal(atCap.withinCap, true);
});

test("四倍上限: 合同成立于改革前/缺日期返回明确错误码", () => {
  assert.equal(getLprFourTimesCap(LPR, "2019-01-01").code, "NO_LPR_BEFORE_REFORM");
  assert.equal(getLprFourTimesCap(LPR, "").code, "MISSING_DATE");
  // 计息入口同样透传改革前错误
  assert.equal(
    calcLprCapInterest({
      lprArr: LPR,
      contractDate: "2019-01-01",
      principal: 1,
      startDate: "2019-01-01",
      endDate: "2019-02-01",
    }).code,
    "NO_LPR_BEFORE_REFORM"
  );
});

// ---------- 买卖合同逾期付款加计 ----------
test("买卖加计 50%: 违约 2024-06-15 锚定 2024-05-20 LPR 3.45 → 5.175%", () => {
  const r = calcSalesContractOverdueInterest({
    lprArr: LPR,
    principal: 50000,
    breachDate: "2024-06-15",
    startDate: "2024-06-15",
    endDate: "2024-09-14",
    surcharge: 0.5,
  });
  assert.equal(r.ok, true);
  assert.equal(r.sourceDate, "2024-05-20");
  assert.equal(r.oneYearLpr, "3.45");
  assert.ok(approx(r.annualRatePct, 5.175));
  assert.equal(r.days, 92);
  // 50000 × 92 × 5.175 / 365 / 100
  assert.ok(approx(r.interest, 652.191780821918));
  assert.equal(r.trace.derivation, "3.45 × (1 + 0.5) = 5.175%");
  assert.equal(r.formula, "50000 × 92 × 5.175 / 365 / 100");
  assert.ok(r.legalBasis.includes("买卖合同"));
});

test("买卖加计 30%: 派生利率 4.485%，默认加计为 50%", () => {
  const r30 = calcSalesContractOverdueInterest({
    lprArr: LPR,
    principal: 50000,
    breachDate: "2024-06-15",
    startDate: "2024-06-15",
    endDate: "2024-09-14",
    surcharge: 0.3,
  });
  assert.ok(approx(r30.annualRatePct, 4.485));
  assert.ok(approx(r30.interest, 565.2328767123288));

  const rDefault = calcSalesContractOverdueInterest({
    lprArr: LPR,
    principal: 50000,
    breachDate: "2024-06-15",
    startDate: "2024-06-15",
    endDate: "2024-09-14",
  });
  assert.equal(rDefault.surcharge, 0.5);
  assert.ok(approx(rDefault.interest, 652.191780821918));
});

test("买卖加计: 比例边界 0.3/0.5 合法，越界返回 INVALID_SURCHARGE", () => {
  const base = {
    lprArr: LPR,
    principal: 1,
    breachDate: "2024-06-15",
    startDate: "2024-06-15",
    endDate: "2024-07-15",
  };
  assert.equal(calcSalesContractOverdueInterest({ ...base, surcharge: 0.3 }).ok, true);
  assert.equal(calcSalesContractOverdueInterest({ ...base, surcharge: 0.5 }).ok, true);
  assert.equal(
    calcSalesContractOverdueInterest({ ...base, surcharge: 0.2 }).code,
    "INVALID_SURCHARGE"
  );
  assert.equal(
    calcSalesContractOverdueInterest({ ...base, surcharge: 0.6 }).code,
    "INVALID_SURCHARGE"
  );
});

test("买卖加计: 违约在改革前走旧规则报错，缺违约日/本金非法报错", () => {
  assert.equal(
    calcSalesContractOverdueInterest({
      lprArr: LPR,
      principal: 1,
      breachDate: "2019-08-19",
      startDate: "2019-08-19",
      endDate: "2019-09-19",
    }).code,
    "NO_LPR_BEFORE_REFORM"
  );
  assert.equal(
    calcSalesContractOverdueInterest({
      lprArr: LPR,
      principal: 1,
      breachDate: "",
      startDate: "2024-01-01",
      endDate: "2024-02-01",
    }).code,
    "MISSING_DATE"
  );
  assert.equal(
    calcSalesContractOverdueInterest({
      lprArr: LPR,
      principal: 0,
      breachDate: "2024-06-15",
      startDate: "2024-06-15",
      endDate: "2024-07-15",
    }).code,
    "INVALID_PRINCIPAL"
  );
});
