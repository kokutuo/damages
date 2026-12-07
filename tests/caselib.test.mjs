/**
 * 本地案件库领域层单测：schema 工厂、不可变更新、结果摘要、多方案对比与快照差异。
 * 全部夹具自包含（合成 LPR 报价），不依赖内置数据条数；不触碰浏览器 API。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CASELIB_SCHEMA_VERSION,
  STANDARD_SCHEME_KIND,
  isCaseRecord,
  summarizeResult,
  createCase,
  createScheme,
  addScheme,
  removeScheme,
  renameCase,
  renameScheme,
  compareSchemes,
  diffAgainstSnapshot,
  calculateInterest,
} from "../src/engine/index.js";

const LPR = [
  { date: "2024-06-01", oneY: "4.20", fiveY: "4.80" },
  { date: "2024-03-01", oneY: "4.00", fiveY: "4.50" },
  { date: "2024-01-01", oneY: "3.50", fiveY: "4.00" },
];

const formOf = (overrides = {}) => ({
  total: 10000,
  startDate: "2024-01-01",
  endDate: "2024-03-31",
  rate: 1,
  lprY: "oneY",
  options: { convention: "ACT/365", includeEndDate: true, interestType: "simple" },
  ...overrides,
});

const calc = (form) => calculateInterest({ lprArr: LPR, form });

const ctx = (id, now) => ({ id, now });
const T0 = 1_700_000_000_000;
const T1 = T0 + 1000;

const dataVersion = {
  lpr: { latestDate: "2024-06-01", count: 3, fingerprint: "FNV1A32:ABCDEF12" },
  benchmark: null,
};

test("summarizeResult: 摘要数值与计息结果一致", () => {
  const result = calc(formOf());
  assert.equal(result.ok, true);
  const summary = summarizeResult(result);
  const expectedDays = result.segments.reduce((s, seg) => s + seg.days, 0);
  assert.equal(summary.principal, result.trace.principal);
  assert.equal(summary.totalDays, expectedDays);
  assert.equal(summary.totalInterest, result.trace.totalInterest);
  assert.equal(summary.segmentCount, result.segments.length);
});

test("summarizeResult: 失败结果抛错，不生成伪摘要", () => {
  const failed = { ok: false, code: "X", message: "失败" };
  assert.throws(() => summarizeResult(failed), /成功的计息结果/);
  assert.throws(() => summarizeResult(null), /成功的计息结果/);
});

test("createCase: 字段完整、缺省值兜底、meta 透传", () => {
  const caseRecord = createCase(
    { name: "借款纠纷 A", caseMeta: { claimant: "张三", respondent: "李四", caseNo: "(2024)京01民初1号" } },
    ctx("case-1", T0)
  );
  assert.equal(caseRecord.id, "case-1");
  assert.equal(caseRecord.schemaVersion, CASELIB_SCHEMA_VERSION);
  assert.equal(caseRecord.name, "借款纠纷 A");
  assert.equal(caseRecord.claimant, "张三");
  assert.equal(caseRecord.respondent, "李四");
  assert.equal(caseRecord.caseNo, "(2024)京01民初1号");
  assert.deepEqual(caseRecord.schemes, []);
  assert.equal(caseRecord.createdAt, T0);
  assert.equal(caseRecord.updatedAt, T0);
  assert.ok(isCaseRecord(caseRecord));

  const fallback = createCase({}, ctx("case-2", T0));
  assert.equal(fallback.name, "未命名案件");
  assert.equal(fallback.claimant, "");
});

test("createCase/createScheme: 未注入 id/now 时抛错（保持纯函数）", () => {
  assert.throws(() => createCase({ name: "x" }), /注入/);
  assert.throws(() => createCase({ name: "x" }, { id: "c" }), /注入/);
  const result = calc(formOf());
  assert.throws(
    () => createScheme({ name: "s", form: formOf(), result }),
    /注入/
  );
});

test("createScheme: 快照含表单克隆/分段克隆/摘要/数据版本，且与入参隔离", () => {
  const form = formOf();
  const result = calc(form);
  const scheme = createScheme({ name: "基准方案", form, result, dataVersion }, ctx("sch-1", T0));

  assert.equal(scheme.id, "sch-1");
  assert.equal(scheme.kind, STANDARD_SCHEME_KIND);
  assert.equal(scheme.name, "基准方案");
  assert.deepEqual(scheme.form, form);
  assert.deepEqual(scheme.segments, result.segments);
  assert.equal(scheme.summary.totalInterest, result.trace.totalInterest);
  assert.deepEqual(scheme.dataVersion, dataVersion);
  assert.equal(scheme.createdAt, T0);

  // 深克隆隔离：事后修改入参不影响已落库快照
  form.total = 999;
  result.segments[0].interest = 1;
  assert.equal(scheme.form.total, 10000);
  assert.notEqual(scheme.segments[0].interest, 1);

  const noVersion = createScheme({ form: formOf(), result }, ctx("sch-2", T0));
  assert.deepEqual(noVersion.dataVersion, { lpr: null, benchmark: null });
  assert.equal(noVersion.name, "未命名方案");
});

test("createScheme: 缺表单或失败结果抛错", () => {
  const result = calc(formOf());
  assert.throws(() => createScheme({ result }, ctx("s", T0)), /表单快照/);
  assert.throws(
    () => createScheme({ form: formOf(), result: { ok: false } }, ctx("s", T0)),
    /成功的计息结果/
  );
});

test("addScheme: 不可变追加并刷新 updatedAt，原案件不被改写", () => {
  const caseRecord = createCase({ name: "案件" }, ctx("c", T0));
  const scheme = createScheme(
    { name: "方案一", form: formOf(), result: calc(formOf()), dataVersion },
    ctx("s1", T0)
  );
  const next = addScheme(caseRecord, scheme, T1);

  assert.equal(next.schemes.length, 1);
  assert.equal(next.schemes[0].id, "s1");
  assert.equal(next.updatedAt, T1);
  assert.equal(next.createdAt, T0);
  // 原记录保持不变
  assert.equal(caseRecord.schemes.length, 0);
  assert.equal(caseRecord.updatedAt, T0);
  assert.notEqual(next, caseRecord);
});

test("addScheme: 非法案件/方案抛错", () => {
  const scheme = createScheme(
    { name: "s", form: formOf(), result: calc(formOf()) },
    ctx("s", T0)
  );
  assert.throws(() => addScheme(null, scheme, T1), /非法案件/);
  assert.throws(() => addScheme(createCase({}, ctx("c", T0)), {}, T1), /非法计息方案/);
  assert.throws(
    () => addScheme(createCase({}, ctx("c", T0)), scheme, "bad"),
    /时间戳/
  );
});

test("removeScheme: 删除目标并刷新时间；目标不存在时不改 updatedAt", () => {
  const c0 = createCase({}, ctx("c", T0));
  const s1 = createScheme({ name: "s1", form: formOf(), result: calc(formOf()) }, ctx("s1", T0));
  const s2 = createScheme({ name: "s2", form: formOf(), result: calc(formOf()) }, ctx("s2", T0));
  const c1 = addScheme(addScheme(c0, s1, T0 + 1), s2, T0 + 2);

  const removed = removeScheme(c1, "s1", T1);
  assert.equal(removed.schemes.length, 1);
  assert.equal(removed.schemes[0].id, "s2");
  assert.equal(removed.updatedAt, T1);
  assert.equal(c1.schemes.length, 2, "原记录不受影响");

  const noop = removeScheme(c1, "missing", T1);
  assert.equal(noop.schemes.length, 2);
  assert.equal(noop.updatedAt, c1.updatedAt);
});

test("renameCase/renameScheme: 去空格、空名抛错、不可变", () => {
  const s1 = createScheme({ name: "旧名", form: formOf(), result: calc(formOf()) }, ctx("s1", T0));
  const c1 = addScheme(createCase({ name: "旧案件" }, ctx("c", T0)), s1, T0 + 1);

  const renamedCase = renameCase(c1, "  新案件  ", T1);
  assert.equal(renamedCase.name, "新案件");
  assert.equal(renamedCase.updatedAt, T1);
  assert.equal(c1.name, "旧案件");

  const renamedScheme = renameScheme(c1, "s1", "新方案名", T1);
  assert.equal(renamedScheme.schemes[0].name, "新方案名");
  assert.equal(c1.schemes[0].name, "旧名");

  assert.throws(() => renameCase(c1, "  ", T1), /案件名称/);
  assert.throws(() => renameScheme(c1, "s1", "", T1), /方案名称/);
});

test("compareSchemes: 空数组返回空结构", () => {
  assert.deepEqual(compareSchemes([]), { baseline: null, rows: [] });
  assert.deepEqual(compareSchemes(undefined), { baseline: null, rows: [] });
});

test("compareSchemes: 单方案差额为 0 且同时为最大/最小、基准", () => {
  const s = createScheme({ name: "唯一", form: formOf(), result: calc(formOf()) }, ctx("s", T0));
  const { baseline, rows } = compareSchemes([s]);
  assert.equal(baseline, "s");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].isBaseline, true);
  assert.equal(rows[0].isMaxInterest, true);
  assert.equal(rows[0].isMinInterest, true);
  assert.equal(rows[0].daysDiff, 0);
  assert.equal(rows[0].interestDiff, 0);
  assert.equal(rows[0].interestDiffText, "0.00");
});

test("compareSchemes: 多方案以首个为基准，差额方向与极值标注正确", () => {
  const baseResult = calc(formOf());
  const higherResult = calc(formOf({ rate: 2 })); // 倍率翻倍 → 利息更高
  const base = createScheme({ name: "基准", form: formOf(), result: baseResult }, ctx("a", T0));
  const higher = createScheme(
    { name: "双倍率", form: formOf({ rate: 2 }), result: higherResult },
    ctx("b", T0)
  );

  const { baseline, rows } = compareSchemes([base, higher]);
  assert.equal(baseline, "a");
  assert.equal(rows[0].isBaseline, true);
  assert.equal(rows[1].isBaseline, false);
  assert.equal(rows[1].isMaxInterest, true);
  assert.equal(rows[0].isMinInterest, true);

  const expectedDiff = higherResult.trace.totalInterest - baseResult.trace.totalInterest;
  assert.ok(expectedDiff > 0);
  assert.equal(rows[1].interestDiff, expectedDiff);
  assert.equal(rows[1].interestDiffText, expectedDiff.toFixed(2));
  assert.equal(rows[1].daysDiff, 0);
  assert.equal(rows[0].interestDiff, 0);
});

test("diffAgainstSnapshot: 同结果零差异，重算变化被检出", () => {
  const form = formOf();
  const scheme = createScheme({ name: "快照", form, result: calc(form), dataVersion }, ctx("s", T0));

  const same = diffAgainstSnapshot(scheme, calc(form));
  assert.equal(same.totalInterestDiff, 0);
  assert.equal(same.totalDaysDiff, 0);
  assert.equal(same.segmentCountDiff, 0);
  assert.equal(same.totalInterestDiffText, "0.00");

  const fresh = calc(formOf({ endDate: "2024-06-30" }));
  const changed = diffAgainstSnapshot(scheme, fresh);
  assert.ok(changed.totalInterestDiff > 0);
  assert.ok(changed.totalDaysDiff > 0);

  assert.throws(() => diffAgainstSnapshot({ id: "x" }, fresh), /非法计息方案/);
});

test("isCaseRecord: 版本不符或结构缺失判定为 false", () => {
  const valid = createCase({}, ctx("c", T0));
  assert.equal(isCaseRecord(valid), true);
  assert.equal(isCaseRecord({ ...valid, schemaVersion: 999 }), false);
  assert.equal(isCaseRecord({ ...valid, schemes: null }), false);
  assert.equal(isCaseRecord(null), false);
  assert.equal(isCaseRecord({}), false);
});
