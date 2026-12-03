/**
 * 计息惯例（day count convention）与 calcTrace 单元测试。
 * 运行：npm test （node:test 自动发现 *.test.mjs）
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DAY_CONVENTIONS,
  thirty360Days,
  countDays,
  yearFraction,
  yearDenominator,
  isSupportedConvention,
  simpleSegmentInterest,
  buildSegments,
} from "../src/engine/index.js";

const LPR = [
  { date: "2024-06-01", oneY: "4.20", fiveY: "4.80" },
  { date: "2024-03-01", oneY: "4.00", fiveY: "4.50" },
  { date: "2024-01-01", oneY: "3.50", fiveY: "4.00" },
];

const FORM = {
  total: 10000,
  startDate: "2024-01-01",
  endDate: "2024-03-31",
  rate: 1,
  lprY: "oneY",
};

const EPS = 1e-9;
const approx = (a, b) => Math.abs(a - b) < EPS;
const build = (options) =>
  buildSegments({ lprArr: LPR, ...FORM, options });

// ---------- daycount 原语 ----------

test("countDays: ACT/365 含/不含截止日", () => {
  assert.equal(countDays("2024-01-01", "2024-01-31"), 31);
  assert.equal(
    countDays("2024-01-01", "2024-01-31", { includeEndDate: false }),
    30
  );
});

test("countDays: ACT/360 分子与 ACT/365 同为实际天数", () => {
  assert.equal(
    countDays("2024-01-01", "2024-01-31", { convention: "ACT/360" }),
    31
  );
});

test("thirty360Days: 整月按 30 天计，与实际天数形成对照", () => {
  // 1 月 1 日到 2 月 1 日：30/360 计 30 天，ACT 计 31 天
  assert.equal(thirty360Days("2024-01-01", "2024-02-01"), 30);
});

test("thirty360Days: 31 号月末规则（NASD / Excel DAYS360）", () => {
  // 起息 31 号视为 30；截止 31 号且起息已为 30 时同样视为 30
  assert.equal(thirty360Days("2024-01-31", "2024-03-31"), 60);
  // 1/31→2/29：起息日归 30，月差 1，日差 29-30=-1
  assert.equal(thirty360Days("2024-01-31", "2024-02-29"), 29);
});

test("countDays: 30/360 含截止日在 thirty360 基础上 +1", () => {
  assert.equal(
    countDays("2024-01-01", "2024-02-01", { convention: "30/360" }),
    31
  );
});

test("yearFraction: 三种惯例的年化分母正确", () => {
  assert.ok(approx(yearFraction("2024-01-01", "2024-01-31"), 31 / 365));
  assert.ok(
    approx(
      yearFraction("2024-01-01", "2024-01-31", { convention: "ACT/360" }),
      31 / 360
    )
  );
  assert.ok(
    approx(
      yearFraction("2024-01-01", "2024-02-01", { convention: "30/360" }),
      31 / 360
    )
  );
});

test("yearDenominator 与 isSupportedConvention 的映射与异常", () => {
  assert.equal(yearDenominator("ACT/365"), 365);
  assert.equal(yearDenominator("ACT/360"), 360);
  assert.equal(yearDenominator("30/360"), 360);
  assert.equal(isSupportedConvention("ACT/365"), true);
  assert.equal(isSupportedConvention("ACT/364"), false);
  assert.throws(() => yearDenominator("ACT/364"), /不支持的计息惯例/);
});

test("simpleSegmentInterest: 单段单利与手算值一致", () => {
  const r = simpleSegmentInterest({
    principal: 10000,
    start: "2024-01-01",
    end: "2024-02-15",
    rateValue: 3.5,
    multiplier: 1,
  });
  assert.equal(r.days, 46);
  assert.ok(approx(r.interest, 44.10958904109589));
});

// ---------- buildSegments 的 options 接线 ----------

test("默认 options 缺省与显式 ACT/365 含截止日单利结果逐分一致", () => {
  const implicit = build(undefined);
  const explicit = build({
    convention: "ACT/365",
    includeEndDate: true,
    interestType: "simple",
  });
  assert.deepEqual(implicit.rows, explicit.rows);
  // 与历史确定值对齐（Sprint 0 基线，防回归）
  assert.equal(implicit.rows[0].days, 60);
  assert.ok(approx(implicit.rows[0].interest, 57.53424657534247));
  assert.equal(implicit.rows[1].days, 31);
  assert.ok(approx(implicit.rows[1].interest, 33.97260273972603));
});

test("includeEndDate=false：仅末端分段扣 1 天，多段总天数=区间自然日差", () => {
  const r = build({ includeEndDate: false });
  assert.equal(r.ok, true);
  assert.equal(r.rows[0].days, 60, "内部分段天数不受影响");
  assert.equal(r.rows[1].days, 30, "末端分段 31→30");
  const totalDays = r.rows.reduce((s, x) => s + x.days, 0);
  assert.equal(totalDays, 90, "Jan1→Mar31 算头不算尾共 90 天");
  // 末端利息：10000 × 30 × 4.0 / 365 / 100
  assert.ok(approx(r.rows[1].interest, 32.87671232876712));
});

test("includeEndDate=false：单段场景同样只扣末端 1 天", () => {
  const r = buildSegments({
    lprArr: LPR,
    ...FORM,
    endDate: "2024-02-15",
    options: { includeEndDate: false },
  });
  assert.equal(r.segments[0].days, 45);
  assert.ok(approx(r.segments[0].interest, 43.150684931506845));
});

test("ACT/360：天数不变、分母改 360", () => {
  const r = buildSegments({
    lprArr: LPR,
    ...FORM,
    endDate: "2024-02-15",
    options: { convention: DAY_CONVENTIONS.ACT_360 },
  });
  assert.equal(r.segments[0].days, 46);
  // 10000 × 46 × 3.5 / 360 / 100
  assert.ok(approx(r.segments[0].interest, 44.72222222222222));
});

test("30/360：单段按每月 30 天计数并以 360 年化", () => {
  const r = buildSegments({
    lprArr: LPR,
    ...FORM,
    endDate: "2024-02-15",
    options: { convention: DAY_CONVENTIONS["30_360"] },
  });
  // thirty360(Jan1,Feb15)=30+14=44，含截止日 45
  assert.equal(r.segments[0].days, 45);
  // 10000 × 45 × 3.5 / 360 / 100
  assert.ok(approx(r.segments[0].interest, 43.75));
});

test("非法惯例与非法计息方式返回明确错误码", () => {
  const badConv = build({ convention: "ACT/364" });
  assert.equal(badConv.ok, false);
  assert.equal(badConv.code, "INVALID_DAY_CONVENTION");

  const badType = build({ interestType: "weekly" });
  assert.equal(badType.ok, false);
  assert.equal(badType.code, "INVALID_INTEREST_TYPE");
});

test("复利：单段时与单利相等，多段时利息大于单利且不做合并", () => {
  const singleSimple = buildSegments({
    lprArr: LPR,
    ...FORM,
    endDate: "2024-02-15",
  });
  const singleCompound = buildSegments({
    lprArr: LPR,
    ...FORM,
    endDate: "2024-02-15",
    options: { interestType: "compound" },
  });
  assert.ok(
    approx(
      singleCompound.trace.totalInterest,
      singleSimple.trace.totalInterest
    )
  );

  const r = build({ interestType: "compound" });
  assert.equal(r.rows.length, 2);
  assert.equal(r.segments.length, 2, "复利下相邻段不可加，不合并");
  // 第一段利息与单利相同，第二段以结转本息 10057.5342... 为基数
  assert.ok(approx(r.rows[0].interest, 57.53424657534247));
  assert.ok(approx(r.rows[1].interest, 34.16806155000938));
  assert.ok(approx(r.trace.totalInterest, 91.70230812535185));
  assert.ok(
    r.trace.totalInterest > 57.53424657534247 + 33.97260273972603,
    "复利总额应高于单利"
  );
});

test("calcTrace：默认口径元数据、分段轨迹与算式完整", () => {
  const r = build();
  const { trace } = r;
  assert.equal(trace.convention, "ACT/365");
  assert.equal(trace.includeEndDate, true);
  assert.equal(trace.interestType, "simple");
  assert.equal(trace.principal, 10000);
  assert.equal(trace.multiplier, 1);
  assert.equal(trace.lprKind, "oneY");
  assert.equal(trace.segments.length, 2);
  assert.deepEqual(
    trace.segments.map((s) => s.rateSourceDate),
    ["2024-01-01", "2024-03-01"]
  );
  for (const seg of trace.segments) {
    assert.match(seg.formula, /\/ 365 \/ 100$/);
    assert.equal(seg.basis, "ACT/365");
    assert.equal(typeof seg.yearFraction, "number");
  }
  assert.ok(
    approx(
      trace.totalInterest,
      r.rows.reduce((s, x) => s + x.interest, 0)
    )
  );
});

test("calcTrace：ACT/360 与 30/360 算式分母切换为 360", () => {
  const act360 = buildSegments({
    lprArr: LPR,
    ...FORM,
    endDate: "2024-02-15",
    options: { convention: "ACT/360" },
  });
  assert.match(act360.trace.segments[0].formula, /\/ 360 \/ 100$/);

  const b30360 = buildSegments({
    lprArr: LPR,
    ...FORM,
    endDate: "2024-02-15",
    options: { convention: "30/360" },
  });
  assert.match(b30360.trace.segments[0].formula, /\/ 360 \/ 100$/);
});

test("真实 lpr.json：ACT 算头不算尾下 2024 全年合并分段合计 365 天（边界可加性）", () => {
  const lpr = JSON.parse(
    readFileSync(new URL("../src/assets/lpr.json", import.meta.url), "utf8")
  );
  const r = buildSegments({
    lprArr: lpr,
    total: 10000,
    startDate: "2024-01-01",
    endDate: "2024-12-31",
    rate: 1,
    lprY: "oneY",
    options: { includeEndDate: false },
  });
  assert.equal(r.ok, true);
  // 完整区间天数以同利率合并后的 segments 为准（rows 为未合并粒度段）
  const totalDays = r.segments.reduce((s, x) => s + x.days, 0);
  assert.equal(totalDays, 365);

  // 含截止日基线仍为 366，两个口径恰好相差 1 天
  const inclusive = buildSegments({
    lprArr: lpr,
    total: 10000,
    startDate: "2024-01-01",
    endDate: "2024-12-31",
    rate: 1,
    lprY: "oneY",
  });
  assert.equal(
    inclusive.segments.reduce((s, x) => s + x.days, 0),
    366
  );
});
