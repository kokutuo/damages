/**
 * 央行贷款基准利率（2019 LPR 改革前）与跨改革期衔接的单元测试。
 * 运行：npm test（node:test 自动发现 *.test.mjs）
 *
 * 数据口径：oneY=一年以内（含一年）档、fiveY=五年以上档，
 * 数值取自央行公告并经中行官网/人民网交叉验证，属静态历史数据可硬编码断言。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildSegments,
  calculateInterest,
  mergeRateTimeline,
  isBeforeLprReform,
  LPR_REFORM_DATE,
  RATE_SOURCE,
  dayjs,
} from "../src/engine/index.js";

const readJson = (name) =>
  JSON.parse(
    readFileSync(new URL(`../src/assets/${name}`, import.meta.url), "utf8")
  );

const LPR = readJson("lpr.json");
const BENCHMARK = readJson("benchmark.json");
const EPS = 1e-9;
const approx = (a, b) => Math.abs(a - b) < EPS;

// 央行公告权威值（2014-11-22 简并为三档后的全部 6 次调整，倒序）
const EXPECTED_BENCHMARK = [
  { date: "2015-10-24", oneY: "4.35", fiveY: "4.90" },
  { date: "2015-08-26", oneY: "4.60", fiveY: "5.15" },
  { date: "2015-06-28", oneY: "4.85", fiveY: "5.40" },
  { date: "2015-05-11", oneY: "5.10", fiveY: "5.65" },
  { date: "2015-03-01", oneY: "5.35", fiveY: "5.90" },
  { date: "2014-11-22", oneY: "5.60", fiveY: "6.15" },
];

// 1. benchmark.json 结构、倒序与权威数值
test("benchmark.json: 6 个调整节点、严格倒序、数值与央行公告一致", () => {
  assert.equal(BENCHMARK.length, 6);
  assert.deepEqual(BENCHMARK, EXPECTED_BENCHMARK);
  for (let i = 0; i < BENCHMARK.length - 1; i++) {
    assert.ok(
      dayjs(BENCHMARK[i].date).isAfter(dayjs(BENCHMARK[i + 1].date))
    );
  }
  // 全部记录均早于 LPR 改革日
  assert.ok(BENCHMARK.every((x) => isBeforeLprReform(x.date)));
  assert.equal(LPR_REFORM_DATE, "2019-08-20");
});

// 2. 时间线合并：条数守恒、倒序、来源标注
test("mergeRateTimeline: 合并后条数守恒、严格倒序并正确标注 source", () => {
  const tl = mergeRateTimeline(LPR, BENCHMARK);
  assert.equal(tl.length, LPR.length + BENCHMARK.length);
  for (let i = 0; i < tl.length - 1; i++) {
    assert.ok(dayjs(tl[i].date).isAfter(dayjs(tl[i + 1].date)));
  }
  const byDate = Object.fromEntries(tl.map((x) => [x.date, x.source]));
  assert.equal(byDate["2015-10-24"], RATE_SOURCE.BENCHMARK);
  assert.equal(byDate["2019-08-20"], RATE_SOURCE.LPR);
  // 最早记录为基准利率起点
  assert.equal(tl[tl.length - 1].date, "2014-11-22");
  assert.equal(tl[tl.length - 1].source, RATE_SOURCE.BENCHMARK);
});

// 3. 缺省/空基准与同日冲突规则
test("mergeRateTimeline: 空基准等价 LPR；同日冲突以 LPR 为准", () => {
  const tl = mergeRateTimeline(LPR, []);
  assert.equal(tl.length, LPR.length);
  assert.ok(tl.every((x) => x.source === RATE_SOURCE.LPR));

  const conflict = mergeRateTimeline(
    [{ date: "2018-01-01", oneY: "4.00", fiveY: "4.80" }],
    [{ date: "2018-01-01", oneY: "9.99", fiveY: "9.99" }]
  );
  assert.equal(conflict.length, 1);
  assert.equal(conflict[0].oneY, "4.00");
  assert.equal(conflict[0].source, RATE_SOURCE.LPR);
});

// 4. 纯基准利率区间：单段、来源、天数与手算利息
test("buildSegments: 纯基准区间按央行利率单段计息（2016 全年 oneY）", () => {
  const r = buildSegments({
    lprArr: LPR,
    benchmarkArr: BENCHMARK,
    total: 10000,
    startDate: "2016-01-01",
    endDate: "2016-12-31",
    rate: 1,
    lprY: "oneY",
  });
  assert.equal(r.ok, true);
  assert.equal(r.segments.length, 1);
  const seg = r.segments[0];
  assert.equal(seg.days, 366); // 2016 闰年，含截止日
  assert.equal(seg.lpr, "4.35");
  assert.equal(seg.source, RATE_SOURCE.BENCHMARK);
  // 10000 × 366 × 4.35 / 365 / 100
  assert.ok(approx(seg.interest, 436.19178082191786));
  assert.equal(r.trace.segments[0].rateSource, RATE_SOURCE.BENCHMARK);
});

// 5. 档次映射：fiveY 取“五年以上”4.90，而非“一至五年”4.75
test("buildSegments: fiveY 映射五年以上档（4.90），不误取一至五年档", () => {
  const r = buildSegments({
    lprArr: LPR,
    benchmarkArr: BENCHMARK,
    total: 10000,
    startDate: "2016-01-01",
    endDate: "2016-12-31",
    rate: 1,
    lprY: "fiveY",
  });
  assert.equal(r.segments[0].lpr, "4.90");
  assert.notEqual(r.segments[0].lpr, "4.75");
});

// 6. 跨改革期：2019-08-20 切分，前段基准、后段 LPR，天数守恒
test("buildSegments: 跨改革期在 2019-08-20 自动衔接基准与 LPR", () => {
  const r = buildSegments({
    lprArr: LPR,
    benchmarkArr: BENCHMARK,
    total: 10000,
    startDate: "2019-01-01",
    endDate: "2020-12-31",
    rate: 1,
    lprY: "oneY",
  });
  assert.equal(r.ok, true);
  const first = r.segments[0];
  assert.equal(first.start, "2019-01-01");
  assert.equal(first.end, "2019-08-19");
  assert.equal(first.days, 231);
  assert.equal(first.lpr, "4.35");
  assert.equal(first.source, RATE_SOURCE.BENCHMARK);

  // 改革后第一段恰从 2019-08-20 起，且全部为 LPR
  const lprSegs = r.segments.filter((s) => s.source === RATE_SOURCE.LPR);
  assert.ok(lprSegs.length >= 1);
  assert.equal(lprSegs[0].start, LPR_REFORM_DATE);
  assert.ok(
    r.segments.every((s, i) =>
      i === 0 ? s.source === RATE_SOURCE.BENCHMARK : true
    )
  );
  // 基准只出现在改革日之前
  assert.ok(
    r.segments
      .filter((s) => s.source === RATE_SOURCE.BENCHMARK)
      .every((s) => dayjs(s.end).isBefore(dayjs(LPR_REFORM_DATE)))
  );
  // 2019(365)+2020(366) 含两端合计 731 天，分段可加
  assert.equal(
    r.segments.reduce((sum, s) => sum + s.days, 0),
    731
  );
});

// 7. 纯 LPR 零回归：传入基准数据不得改变 2019 改革后区间的结果
test("零回归: 纯 LPR 区间传/不传 benchmarkArr 的 segments 深相等", () => {
  const form = {
    total: 10000,
    startDate: "2024-01-01",
    endDate: "2024-12-31",
    rate: 1,
    lprY: "oneY",
  };
  const without = calculateInterest({ lprArr: LPR, form });
  const withBenchmark = calculateInterest({
    lprArr: LPR,
    benchmarkArr: BENCHMARK,
    form,
  });
  assert.deepEqual(withBenchmark.segments, without.segments);
  assert.ok(
    withBenchmark.segments.every((s) => s.source === RATE_SOURCE.LPR)
  );
});

// 8. 起息日早于基准起点（2014-11-22）仍明确报错
test("buildSegments: 起息日早于最早基准记录返回 NO_INITIAL_LPR", () => {
  const r = buildSegments({
    lprArr: LPR,
    benchmarkArr: BENCHMARK,
    total: 10000,
    startDate: "2014-01-01",
    endDate: "2016-12-31",
    rate: 1,
    lprY: "oneY",
  });
  assert.equal(r.ok, false);
  assert.equal(r.code, "NO_INITIAL_LPR");
  assert.ok(r.message.includes("无法计算"));
});

// 9. 跨体系同值不被 mergeLPR 误并（针对性防护）
test("mergeLPR 防护: 基准与 LPR 数值相同也保持分段（合成数据）", () => {
  const r = buildSegments({
    lprArr: [
      { date: "2020-01-01", oneY: "3.80", fiveY: "4.65" },
      { date: "2019-08-20", oneY: "4.00", fiveY: "4.85" },
    ],
    benchmarkArr: [{ date: "2018-06-01", oneY: "4.00", fiveY: "5.00" }],
    total: 10000,
    startDate: "2019-01-01",
    endDate: "2020-06-30",
    rate: 1,
    lprY: "oneY",
  });
  assert.equal(r.segments.length, 3);
  assert.equal(r.segments[0].source, RATE_SOURCE.BENCHMARK);
  assert.equal(r.segments[1].source, RATE_SOURCE.LPR);
  // 前两段利率数值相同但来源不同，必须各自独立
  assert.equal(r.segments[0].lpr, "4.00");
  assert.equal(r.segments[1].lpr, "4.00");
  assert.equal(
    r.segments.reduce((sum, s) => sum + s.days, 0),
    231 + 134 + 182
  );
});

// 10. 体系内同值相邻仍正常合并（防护不影响既有合并语义）
test("mergeLPR 语义不变: 纯 LPR 同值相邻段合并为一段", () => {
  const r = buildSegments({
    lprArr: [
      { date: "2020-01-01", oneY: "4.00", fiveY: "4.65" },
      { date: "2019-08-20", oneY: "4.00", fiveY: "4.85" },
      { date: "2018-01-01", oneY: "4.00", fiveY: "4.90" },
    ],
    total: 10000,
    startDate: "2019-01-01",
    endDate: "2020-06-30",
    rate: 1,
    lprY: "oneY",
  });
  assert.equal(r.segments.length, 1);
  assert.equal(r.segments[0].source, RATE_SOURCE.LPR);
  assert.equal(r.segments[0].days, 547);
});
