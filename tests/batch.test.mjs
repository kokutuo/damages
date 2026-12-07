/**
 * 批量计息领域层单测：列定位、行映射、日期/期限归一化、逐行校验计息、汇总构造。
 * 全部夹具自包含（合成 LPR 报价），不依赖内置 lpr.json/benchmark.json 条数；不触碰浏览器 API。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BATCH_TEMPLATE_HEADERS,
  BATCH_SUMMARY_HEADERS,
  locateBatchColumns,
  mapBatchRow,
  isEmptyBatchRow,
  parseBatchAoa,
  normalizeDateString,
  normalizeTermType,
  computeBatchItem,
  computeBatch,
  buildBatchSummary,
  termLabelOf,
  calculateInterest,
} from "../src/engine/index.js";

// 合成 LPR（按日期倒序），不依赖内置数据文件
const LPR = [
  { date: "2024-06-01", oneY: "4.20", fiveY: "4.80" },
  { date: "2024-01-01", oneY: "3.50", fiveY: "4.00" },
];

const standardHeader = [...BATCH_TEMPLATE_HEADERS];

const goodAoaRow = (patch = {}) => {
  const f = {
    caseLabel: "案件A",
    total: 10000,
    startDate: "2024-01-01",
    endDate: "2024-03-31",
    rate: 1,
    lprY: "一年期",
    ...patch,
  };
  return [f.caseLabel, f.total, f.startDate, f.endDate, f.rate, f.lprY];
};

test("locateBatchColumns: 标准表头定位全部字段，缺列给出 missing", () => {
  const { colMap, missing } = locateBatchColumns(standardHeader);
  assert.deepEqual(Object.keys(colMap).sort(), [
    "caseLabel",
    "endDate",
    "lprY",
    "rate",
    "startDate",
    "total",
  ]);
  assert.deepEqual(missing, []);

  const alias = locateBatchColumns(["备注", "本金", "起息日", "截止日", "倍率", "报价档次"]);
  assert.deepEqual(alias.missing, []);
  assert.equal(alias.colMap.total, 1);

  const broken = locateBatchColumns(["案件标识", "本金(元)", "起息日", "截止日", "倍率"]);
  assert.ok(broken.missing.includes("期限类型"));
});

test("mapBatchRow: 按列下标映射、字符串去空白、保留行号", () => {
  const { colMap } = locateBatchColumns(standardHeader);
  const mapped = mapBatchRow([" 案号1 ", " 10000 ", "2024-01-01", "2024-03-31", 1, "一年期"], colMap, 7);
  assert.equal(mapped.rowNo, 7);
  assert.equal(mapped.caseLabel, "案号1");
  assert.equal(mapped.total, "10000");
  assert.equal(mapped.lprY, "一年期");
});

test("isEmptyBatchRow: 关键字段全空判空，任一有值非空", () => {
  const { colMap } = locateBatchColumns(standardHeader);
  assert.equal(isEmptyBatchRow(mapBatchRow(["", "", "", "", "", ""], colMap, 2)), true);
  assert.equal(isEmptyBatchRow(mapBatchRow(["x", "", "", "", "", ""], colMap, 3)), true);
  assert.equal(isEmptyBatchRow(mapBatchRow(goodAoaRow(), colMap, 4)), false);
});

test("parseBatchAoa: 定位表头、跳过空行、行号按表格 1 基", () => {
  const aoa = [
    ["无关首行"],
    standardHeader,
    goodAoaRow(),
    ["", "", "", "", "", ""],
    goodAoaRow({ caseLabel: "案件B", total: 20000 }),
  ];
  const { rows, error, headerRowIndex } = parseBatchAoa(aoa);
  assert.equal(error, undefined);
  assert.equal(headerRowIndex, 1);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.rowNo), [3, 5]);
  assert.equal(rows[1].caseLabel, "案件B");
});

test("parseBatchAoa: 空文件与缺表头返回中文错误", () => {
  assert.match(parseBatchAoa([]).error, /空/);
  assert.match(parseBatchAoa([["a", "b"], ["1", "2"]]).error, /标准表头/);
});

test("normalizeDateString: 多形态归一化，非法与数字序列号返回 null", () => {
  assert.equal(normalizeDateString("2024/1/3"), "2024-01-03");
  assert.equal(normalizeDateString("2024.1.3"), "2024-01-03");
  assert.equal(normalizeDateString("2024年1月3日"), "2024-01-03");
  assert.equal(normalizeDateString(new Date(2024, 0, 1)), "2024-01-01");
  assert.equal(normalizeDateString("2024-13-40"), null);
  assert.equal(normalizeDateString("not-a-date"), null);
  assert.equal(normalizeDateString(45292), null);
  assert.equal(normalizeDateString(""), null);
});

test("normalizeTermType: 中英文与档次映射，非法拒绝", () => {
  assert.deepEqual(normalizeTermType("一年期"), { ok: true, value: "oneY" });
  assert.deepEqual(normalizeTermType("五年期"), { ok: true, value: "fiveY" });
  assert.deepEqual(normalizeTermType("oneY"), { ok: true, value: "oneY" });
  assert.equal(normalizeTermType("三年期").ok, false);
  assert.equal(normalizeTermType("").ok, false);
  assert.equal(termLabelOf("fiveY"), "五年期");
});

test("computeBatchItem: 成功行与单案引擎结果逐分等价", () => {
  const { colMap } = locateBatchColumns(standardHeader);
  const row = mapBatchRow(goodAoaRow(), colMap, 2);
  const item = computeBatchItem({ row, lprArr: LPR, benchmarkArr: [] });
  assert.equal(item.ok, true);

  const single = calculateInterest({
    lprArr: LPR,
    form: {
      total: 10000,
      startDate: "2024-01-01",
      endDate: "2024-03-31",
      rate: 1,
      lprY: "oneY",
      options: { convention: "ACT/365", includeEndDate: true, interestType: "simple" },
    },
  });
  assert.equal(item.totalDays, single.segments.reduce((s, x) => s + x.days, 0));
  assert.equal(item.totalInterest, single.trace.totalInterest);
  assert.equal(item.segmentCount, single.segments.length);
  // 手算：10000 × 91 × 3.50 / 365 / 100 ≈ 87.26
  assert.equal(Math.round(item.totalInterest * 100) / 100, 87.26);
});

test("computeBatchItem: 五年期取 fiveY 报价，利息区别于一年期", () => {
  const { colMap } = locateBatchColumns(standardHeader);
  const rowOne = mapBatchRow(goodAoaRow(), colMap, 2);
  const rowFive = mapBatchRow(goodAoaRow({ caseLabel: "案件F", lprY: "五年期" }), colMap, 3);
  const one = computeBatchItem({ row: rowOne, lprArr: LPR, benchmarkArr: [] });
  const five = computeBatchItem({ row: rowFive, lprArr: LPR, benchmarkArr: [] });
  assert.equal(five.ok, true);
  assert.ok(five.totalInterest > one.totalInterest);
});

test("computeBatchItem: 本金非法（负/零/文本）转失败且不抛错", () => {
  const { colMap } = locateBatchColumns(standardHeader);
  for (const bad of [-1, 0, "abc"]) {
    const row = mapBatchRow(goodAoaRow({ total: bad }), colMap, 2);
    const item = computeBatchItem({ row, lprArr: LPR, benchmarkArr: [] });
    assert.equal(item.ok, false);
    assert.equal(item.code, "BATCH_ROW_INVALID");
    assert.match(item.message, /本金/);
  }
});

test("computeBatchItem: 倍率非法与期限非法转失败", () => {
  const { colMap } = locateBatchColumns(standardHeader);
  const badRate = mapBatchRow(goodAoaRow({ rate: 0 }), colMap, 2);
  assert.equal(computeBatchItem({ row: badRate, lprArr: LPR, benchmarkArr: [] }).ok, false);
  const badTerm = mapBatchRow(goodAoaRow({ lprY: "三年期" }), colMap, 3);
  assert.match(computeBatchItem({ row: badTerm, lprArr: LPR, benchmarkArr: [] }).message, /期限/);
});

test("computeBatchItem: 日期颠倒走 validateFormData 的 DATE_ORDER_INVALID", () => {
  const { colMap } = locateBatchColumns(standardHeader);
  const row = mapBatchRow(goodAoaRow({ startDate: "2024-03-31", endDate: "2024-01-01" }), colMap, 2);
  const item = computeBatchItem({ row, lprArr: LPR, benchmarkArr: [] });
  assert.equal(item.ok, false);
  assert.equal(item.code, "DATE_ORDER_INVALID");
});

test("computeBatchItem: 起息日早于最早利率记录转 NO_INITIAL_LPR 失败", () => {
  const { colMap } = locateBatchColumns(standardHeader);
  const row = mapBatchRow(goodAoaRow({ startDate: "2000-01-01", endDate: "2000-03-31" }), colMap, 2);
  const item = computeBatchItem({ row, lprArr: LPR, benchmarkArr: [] });
  assert.equal(item.ok, false);
  assert.equal(item.code, "NO_INITIAL_LPR");
});

test("computeBatch: 好坏混合不阻断、成败计数正确且顺序保持", () => {
  const { colMap } = locateBatchColumns(standardHeader);
  const rows = [
    mapBatchRow(goodAoaRow(), colMap, 2),
    mapBatchRow(goodAoaRow({ caseLabel: "坏行", total: -5 }), colMap, 3),
    mapBatchRow(goodAoaRow({ caseLabel: "好行B", total: 20000 }), colMap, 4),
  ];
  const results = computeBatch(rows, LPR, []);
  assert.equal(results.length, 3);
  assert.deepEqual(results.map((r) => r.ok), [true, false, true]);
  assert.equal(results.filter((r) => r.ok).length, 2);
  assert.equal(results[1].caseLabel, "坏行");
});

test("buildBatchSummary: 首行表头，成功/失败行字段与状态正确", () => {
  const { colMap } = locateBatchColumns(standardHeader);
  const results = computeBatch(
    [
      mapBatchRow(goodAoaRow(), colMap, 2),
      mapBatchRow(goodAoaRow({ caseLabel: "坏行", total: -5 }), colMap, 3),
    ],
    LPR,
    []
  );
  const summary = buildBatchSummary(results);
  assert.equal(summary.length, 3);
  assert.deepEqual(summary[0], BATCH_SUMMARY_HEADERS);
  const successRow = summary[1];
  assert.equal(successRow[9], "成功");
  assert.equal(successRow[5], "一年期");
  assert.equal(typeof successRow[7], "number");
  const failRow = summary[2];
  assert.equal(failRow[9], "失败");
  assert.equal(failRow[6], "");
  assert.equal(failRow[7], "");
  assert.match(failRow[10], /本金/);
});

test("端到端: parseBatchAoa → computeBatch 全链路", () => {
  const aoa = [
    standardHeader,
    goodAoaRow(),
    goodAoaRow({ caseLabel: "B", total: 5000, endDate: "2024-06-30", rate: 2, lprY: "五年期" }),
  ];
  const { rows } = parseBatchAoa(aoa);
  const results = computeBatch(rows, LPR, []);
  assert.equal(results.every((r) => r.ok), true);
  const summary = buildBatchSummary(results);
  assert.equal(summary.length, 3);
  assert.deepEqual(summary.slice(1).map((r) => r[9]), ["成功", "成功"]);
});
