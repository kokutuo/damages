/**
 * 计息引擎单元测试（Node 内置 node:test，零第三方测试依赖）。
 * 运行：npm test （等价于 node --test tests/）
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  round,
  diffDays,
  dayjs,
  selectApplicableLpr,
  mergeLPR,
  buildSegments,
  calculateInterest,
  validateFormData,
} from "../src/engine/index.js";

// 合成报价（与真实数据同为日期倒序），便于手工核算确定值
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
// 注入合成报价的 buildSegments 快捷方式，用例只需覆盖表单字段
const build = (overrides = {}) =>
  buildSegments({ lprArr: LPR, ...FORM, ...overrides });

// 1. round 舍入因子——直接拦截历史上的 10^2 位异或 bug
// 正确实现因子 100：0.005×100=0.5 → 0.01；旧 bug 因子为 8：0.005×8=0.04 → 0.00
test("round: 舍入因子为 10^pre 而非位异或结果（防 10^n bug 回归）", () => {
  assert.equal(round(0.005, 2), "0.01");
  assert.equal(round(0.0005, 3), "0.001");
});

// 2. round 对已知金额的准确性
test("round: 25235.956 保留两位为 25235.96", () => {
  assert.equal(round(25235.956, 2), "25235.96");
});

// 3. round 默认两位且返回定长字符串
test("round: 默认保留两位小数并补零", () => {
  assert.equal(round(82.194), "82.19");
  assert.equal(round(100), "100.00");
});

// 4. round 三位小数场景（intFt 场景）
test("round: 可指定三位小数", () => {
  assert.equal(round(82.1944, 3), "82.194");
});

// 5. diffDays 基础差值
test("diffDays: 1 月内自然日差", () => {
  assert.equal(diffDays("2024-01-31", "2024-01-01"), 30);
});

// 6. diffDays 闰年与同日
test("diffDays: 2024 闰年跨度与同日零差", () => {
  assert.equal(diffDays("2024-03-01", "2024-01-01"), 60);
  assert.equal(diffDays("2024-01-01", "2024-01-01"), 0);
});

// 7. selectApplicableLpr 基础筛选
test("selectApplicableLpr: 区间内调整 + 起息日适用报价", () => {
  const { withinRange, initialLpr } = selectApplicableLpr(
    LPR,
    "2024-01-01",
    "2024-03-31"
  );
  assert.equal(withinRange.length, 1);
  assert.equal(withinRange[0].date, "2024-03-01");
  assert.equal(initialLpr.date, "2024-01-01");
});

// 8. 起息日早于最早数据
test("selectApplicableLpr: 起息日早于最早记录时 initialLpr 为空", () => {
  const { initialLpr } = selectApplicableLpr(LPR, "2018-01-01", "2024-03-31");
  assert.equal(initialLpr, undefined);
});

// 9. 临界日：调整日=起息日排除、=截止日纳入
test("selectApplicableLpr: 起息日当天调整不纳入区间，截止日当天调整纳入", () => {
  const startEdge = selectApplicableLpr(LPR, "2024-03-01", "2024-06-30");
  assert.deepEqual(
    withinRangeDates(startEdge),
    ["2024-06-01"],
    "起息日当天的调整应排除，仅 6 月调整在区间内"
  );
  assert.equal(startEdge.initialLpr.date, "2024-03-01");

  const endEdge = selectApplicableLpr(LPR, "2024-01-01", "2024-03-01");
  assert.deepEqual(withinRangeDates(endEdge), ["2024-03-01"]);
});

// 10. 单条适用报价分支（含截止日 +1）
test("buildSegments: 单条报价整段计息，天数含截止日", () => {
  const r = build({ endDate: "2024-02-15" });
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 1);
  assert.equal(r.segments[0].days, 46);
  assert.equal(r.segments[0].lpr, "3.50");
  // 10000 × 46 × 3.5 / 365 / 100
  assert.ok(approx(r.segments[0].interest, 44.10958904109589));
});

// 11. 两段式分段结构（最旧段/最新段分支）
test("buildSegments: 一次调息产生两段，日期与天数正确", () => {
  const r = build();
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].start, "2024-01-01");
  assert.equal(r.rows[0].end, "2024-02-29");
  assert.equal(r.rows[0].lpr, "3.50");
  assert.equal(r.rows[0].days, 60);
  assert.equal(r.rows[1].start, "2024-03-01");
  assert.equal(r.rows[1].end, "2024-03-31");
  assert.equal(r.rows[1].days, 31);
  assert.equal(r.rows[1].lpr, "4.00");
});

// 12. 两段式利息手算对齐
test("buildSegments: 两段利息与手算值一致", () => {
  const { rows } = build();
  assert.ok(approx(rows[0].interest, 57.53424657534247));
  assert.ok(approx(rows[1].interest, 33.97260273972603));
});

// 13. 三段式中间段分支与全年天数守恒
test("buildSegments: 两次调息产出三段，中间段天数及总天数守恒", () => {
  const r = build({ endDate: "2024-06-30" });
  assert.equal(r.rows.length, 3);
  assert.equal(r.rows[0].days, 60);
  assert.equal(r.rows[1].start, "2024-03-01");
  assert.equal(r.rows[1].end, "2024-05-31");
  assert.equal(r.rows[1].days, 92);
  assert.equal(r.rows[2].days, 30);
  assert.equal(60 + 92 + 30, 182);
  assert.equal(r.rows[0].total, 10000);
});

// 14. 五年期取价
test("buildSegments: lprY=fiveY 取五年期利率", () => {
  const r = build({ lprY: "fiveY", endDate: "2024-02-15" });
  assert.equal(r.segments[0].lpr, "4.00");
  // 10000 × 46 × 4.0 / 365 / 100
  assert.ok(approx(r.segments[0].interest, 50.41095890410959));
});

// 15. 倍率生效
test("buildSegments: 倍率 1.5 时利息为单倍的 1.5 倍", () => {
  const base = build({ endDate: "2024-02-15" });
  const boosted = build({ endDate: "2024-02-15", rate: 1.5 });
  assert.ok(
    approx(boosted.segments[0].interest, base.segments[0].interest * 1.5)
  );
});

// 16. 无初始报价错误码
test("buildSegments: 起息日早于最早数据返回 NO_INITIAL_LPR", () => {
  const r = build({ startDate: "2018-01-01" });
  assert.equal(r.ok, false);
  assert.equal(r.code, "NO_INITIAL_LPR");
  assert.ok(r.message.includes("无法计算"));
});

// 17. mergeLPR 同利率相邻段合并
test("mergeLPR: 同利率相邻段合并，天数/利息累加、截止日后移", () => {
  const rows = [
    seg("2024-01-01", "2024-01-31", 31, "3.50", 10),
    seg("2024-02-01", "2024-02-29", 29, "3.50", 9.3),
    seg("2024-03-01", "2024-03-31", 31, "4.00", 11),
  ];
  const merged = mergeLPR(rows);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].days, 60);
  assert.equal(merged[0].end, "2024-02-29");
  assert.equal(merged[0].interest, 19.3);
  assert.equal(merged[1].lpr, "4.00");
  assert.equal(merged[1].days, 31);
});

// 18. mergeLPR 空数组与异利率不合并
test("mergeLPR: 空数组原样返回、不同利率保持独立", () => {
  assert.deepEqual(mergeLPR([]), []);
  const rows = [
    seg("2024-01-01", "2024-01-31", 31, "3.50", 10),
    seg("2024-02-01", "2024-02-29", 29, "4.00", 9.3),
  ];
  assert.equal(mergeLPR(rows).length, 2);
});

// 19. validateFormData 四类失败码 + 合法通过
test("validateFormData: 覆盖全部失败码与合法场景", () => {
  const base = {
    total: 10000,
    startDate: "2024-01-01",
    endDate: "2024-03-01",
    rate: 1,
  };
  const failures = [
    [{ ...base, total: null }, "INVALID_PRINCIPAL"],
    [{ ...base, total: -500 }, "INVALID_PRINCIPAL"],
    [{ ...base, total: "" }, "INVALID_PRINCIPAL"],
    [{ ...base, startDate: "", endDate: "" }, "MISSING_DATE"],
    [
      { ...base, startDate: "2024-03-02", endDate: "2024-03-01" },
      "DATE_ORDER_INVALID",
    ],
    [{ ...base, rate: 0 }, "INVALID_RATE"],
    [{ ...base, rate: "" }, "INVALID_RATE"],
  ];
  for (const [form, code] of failures) {
    const r = validateFormData(form);
    assert.equal(r.valid, false);
    assert.equal(r.code, code);
    assert.ok(typeof r.message === "string" && r.message.length > 0);
  }
  assert.equal(validateFormData(base).valid, true);
});

// 20. calculateInterest 高层入口与 buildSegments 行为一致
test("calculateInterest: 表单入口输出与引擎分段结果一致", () => {
  const viaForm = calculateInterest({ lprArr: LPR, form: FORM });
  const direct = buildSegments({ lprArr: LPR, ...FORM });
  assert.equal(viaForm.ok, true);
  assert.deepEqual(viaForm.segments, direct.segments);
  // 不同利率不合并时，segments 与 rows 等价
  assert.equal(viaForm.segments.length, viaForm.rows.length);
});

// 21. 真实 lpr.json 结构与全年天数守恒（不硬编码条数，容忍数据更新）
test("真实 lpr.json: 字段完整、严格倒序、2024 全年分段合计 366 天", () => {
  const lpr = JSON.parse(
    readFileSync(new URL("../src/assets/lpr.json", import.meta.url), "utf8")
  );
  assert.ok(lpr.length >= 80);
  for (const item of lpr) {
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(item.date));
    assert.ok(item.oneY && item.fiveY);
  }
  for (let i = 0; i < lpr.length - 1; i++) {
    assert.ok(dayjs(lpr[i].date).isAfter(dayjs(lpr[i + 1].date)));
  }
  assert.equal(lpr[lpr.length - 1].date, "2019-08-20");

  const r = calculateInterest({
    lprArr: lpr,
    form: {
      total: 10000,
      startDate: "2024-01-01",
      endDate: "2024-12-31",
      rate: 1,
      lprY: "oneY",
    },
  });
  assert.equal(r.ok, true);
  const totalDays = r.segments.reduce((sum, s) => sum + s.days, 0);
  assert.equal(totalDays, 366);
});

// —— 测试辅助函数 ——
function withinRangeDates(result) {
  return result.withinRange.map((x) => x.date);
}

function seg(start, end, days, lpr, interest) {
  return { total: 10000, start, end, days, lpr, interest };
}
