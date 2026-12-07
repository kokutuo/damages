/**
 * 利率数据版本描述单测：截止日/期数/来源/内容指纹的正确性与稳定性。
 * 真实数据集断言一律动态取值（不硬编码报价条数，Actions 自动更新 lpr.json 后不致误报）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  buildRateDataVersion,
  buildRateBlock,
  formatRateBlock,
  fnv1a32Hex,
} from "../src/engine/index.js";

const lprData = JSON.parse(fs.readFileSync(new URL("../src/assets/lpr.json", import.meta.url), "utf8"));
const benchmarkData = JSON.parse(
  fs.readFileSync(new URL("../src/assets/benchmark.json", import.meta.url), "utf8")
);

const mockLpr = [
  { date: "2024-06-20", oneY: "3.35", fiveY: "3.85" },
  { date: "2024-05-20", oneY: "3.45", fiveY: "3.95" },
  { date: "2023-12-20", oneY: "3.45", fiveY: "3.95" },
];

test("数据版本：真实 LPR/基准数据集的截止日、期数与指纹动态正确", () => {
  const v = buildRateDataVersion({ lprArr: lprData, benchmarkArr: benchmarkData });

  // 不硬编码条数：与数据文件实际长度/日期极值保持一致
  const lprDates = lprData.map((r) => r.date).sort();
  assert.equal(v.lpr.count, lprData.length);
  assert.equal(v.lpr.earliestDate, lprDates[0]);
  assert.equal(v.lpr.latestDate, lprDates[lprDates.length - 1]);
  assert.match(v.lpr.fingerprint, /^FNV1A32:[0-9A-F]{8}$/);
  assert.ok(v.lpr.sourceName.includes("全国银行间同业拆借中心"));
  assert.equal(v.lpr.label, "LPR 数据版本");

  const benchDates = benchmarkData.map((r) => r.date).sort();
  assert.equal(v.benchmark.count, benchmarkData.length);
  assert.equal(v.benchmark.earliestDate, benchDates[0]);
  assert.equal(v.benchmark.latestDate, benchDates[benchDates.length - 1]);
  assert.match(v.benchmark.fingerprint, /^FNV1A32:[0-9A-F]{8}$/);
  assert.ok(v.benchmark.sourceName.includes("中国人民银行"));
});

test("数据版本：指纹对入参顺序不敏感（归一化后恒定）", () => {
  const shuffled = [mockLpr[2], mockLpr[0], mockLpr[1]];
  const a = buildRateBlock(mockLpr, "lpr");
  const b = buildRateBlock(shuffled, "lpr");
  assert.equal(a.fingerprint, b.fingerprint, "同一数据集乱序后指纹必须一致");
  assert.equal(a.latestDate, b.latestDate);
});

test("数据版本：任一记录利率被改动即检出指纹变化（篡改检出）", () => {
  const original = buildRateBlock(mockLpr, "lpr");
  const tampered = buildRateBlock(
    mockLpr.map((r, i) => (i === 0 ? { ...r, oneY: "9.99" } : r)),
    "lpr"
  );
  assert.notEqual(original.fingerprint, tampered.fingerprint);
});

test("数据版本：重复构建结果确定性一致", () => {
  const v1 = buildRateDataVersion({ lprArr: lprData, benchmarkArr: benchmarkData });
  const v2 = buildRateDataVersion({ lprArr: lprData, benchmarkArr: benchmarkData });
  assert.deepEqual(v1, v2);
});

test("数据版本：空/缺数据集对应块为 null，整体不抛错", () => {
  assert.equal(buildRateBlock([], "lpr"), null);
  assert.equal(buildRateBlock(undefined, "benchmark"), null);
  const empty = buildRateDataVersion({});
  assert.equal(empty.lpr, null);
  assert.equal(empty.benchmark, null);
});

test("数据版本：formatRateBlock 输出含截止日、期数、指纹与来源", () => {
  const block = buildRateBlock(mockLpr, "lpr");
  const text = formatRateBlock(block);
  for (const s of ["截至 2024-06-20", "共 3 期", "最早 2023-12-20", "FNV1A32:", "来源："]) {
    assert.ok(text.includes(s), `版本表述应包含：${s}`);
  }
  assert.equal(formatRateBlock(null), "");
});

test("数据版本：FNV-1a 已知向量稳定（8 位大写十六进制）", () => {
  // 空串是 FNV-1a 官方基准向量：offset basis 0x811c9dc5
  assert.equal(fnv1a32Hex(""), "811C9DC5");
  assert.match(fnv1a32Hex("abc"), /^[0-9A-F]{8}$/);
});
