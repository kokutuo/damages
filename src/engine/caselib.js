/**
 * 本地案件库领域层（纯函数）。
 * 定义案件 / 计息方案的持久化 schema、工厂、不可变更新与多方案对比，
 * 不依赖 Vue / IndexedDB / 浏览器 API，可在 Node 单测中直接使用。
 * 浏览器侧的 IndexedDB 读写见 src/utils/caseStore.js。
 *
 * 设计约定：
 * - id 与时间戳由调用方注入（浏览器侧用 crypto.randomUUID() / Date.now()），
 *   本模块不直接读取时钟或随机源，保证纯函数可确定性测试。
 * - 所有更新均为不可变更新，返回全新对象，绝不改写入参。
 */
import { round } from "./number.js";

/** 案件记录 schema 版本，后续结构演进时据此迁移。 */
export const CASELIB_SCHEMA_VERSION = 1;

/** 标准分段计息方案（S3 首期唯一支持的方案类型）。 */
export const STANDARD_SCHEME_KIND = "standard";

/** 数据版本缺省占位（调用方未提供利率数据版本时使用）。 */
function emptyDataVersion() {
  return { lpr: null, benchmark: null };
}

/** 结构化克隆：案件库内容均为 JSON 安全的普通对象/数组。 */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function requireCtx(ctx) {
  if (!ctx || typeof ctx.now !== "number" || !ctx.id) {
    throw new Error("案件库工厂需要注入 { id, now }");
  }
  return ctx;
}

function assertNow(now) {
  if (typeof now !== "number") {
    throw new Error("案件库更新需要注入数值型时间戳 now");
  }
}

function assertCase(caseRecord) {
  if (!isCaseRecord(caseRecord)) {
    throw new Error("非法案件记录");
  }
}

function assertScheme(scheme) {
  if (!scheme || scheme.kind !== STANDARD_SCHEME_KIND || !scheme.id || !scheme.form) {
    throw new Error("非法计息方案记录");
  }
}

/**
 * 校验对象是否为当前版本的案件记录。
 * @param {*} obj
 * @returns {boolean}
 */
export function isCaseRecord(obj) {
  return (
    !!obj &&
    obj.schemaVersion === CASELIB_SCHEMA_VERSION &&
    typeof obj.id === "string" &&
    Array.isArray(obj.schemes)
  );
}

/**
 * 从标准计息成功结果提取可持久化摘要。
 * @param {{ok:true, segments:Array, trace:object}} result calculateInterest 成功结果
 * @returns {{principal:number, totalDays:number, totalInterest:number, segmentCount:number}}
 */
export function summarizeResult(result) {
  if (!result || result.ok !== true || !result.trace) {
    throw new Error("仅成功的计息结果可生成摘要");
  }
  const segments = Array.isArray(result.segments) ? result.segments : [];
  return {
    principal: result.trace.principal,
    totalDays: segments.reduce((sum, seg) => sum + seg.days, 0),
    totalInterest: result.trace.totalInterest,
    segmentCount: segments.length,
  };
}

/**
 * 创建空案件记录。
 * @param {object} input
 * @param {string} input.name 案件名称
 * @param {{claimant?:string, respondent?:string, caseNo?:string}} [input.caseMeta]
 * @param {{id:string, now:number}} ctx 注入的 id 与时间戳
 * @returns {object}
 */
export function createCase({ name, caseMeta } = {}, ctx) {
  const { id, now } = requireCtx(ctx);
  const meta = caseMeta || {};
  return {
    id,
    schemaVersion: CASELIB_SCHEMA_VERSION,
    name: name || "未命名案件",
    claimant: meta.claimant || "",
    respondent: meta.respondent || "",
    caseNo: meta.caseNo || "",
    createdAt: now,
    updatedAt: now,
    schemes: [],
  };
}

/**
 * 由表单与计息结果创建标准计息方案快照。
 * 同时保存输入快照、结果摘要、合并分段与利率数据版本，支持离线还原与举证追溯。
 * @param {object} input
 * @param {string} input.name 方案名称
 * @param {object} input.form formData 快照
 * @param {object} input.result calculateInterest 成功结果
 * @param {{lpr:object|null, benchmark:object|null}} [input.dataVersion]
 * @param {{id:string, now:number}} ctx
 * @returns {object}
 */
export function createScheme({ name, form, result, dataVersion } = {}, ctx) {
  const { id, now } = requireCtx(ctx);
  if (!form || typeof form !== "object") {
    throw new Error("创建方案需要表单快照 form");
  }
  return {
    id,
    kind: STANDARD_SCHEME_KIND,
    name: name || "未命名方案",
    form: clone(form),
    summary: summarizeResult(result),
    segments: clone(result.segments),
    dataVersion: dataVersion || emptyDataVersion(),
    createdAt: now,
  };
}

/**
 * 向案件追加方案（不可变），并刷新 updatedAt。
 * @returns {object} 新案件记录
 */
export function addScheme(caseRecord, scheme, now) {
  assertCase(caseRecord);
  assertScheme(scheme);
  assertNow(now);
  return {
    ...caseRecord,
    schemes: [...caseRecord.schemes, scheme],
    updatedAt: now,
  };
}

/**
 * 删除指定方案（不可变）；目标不存在时原样返回新对象（updatedAt 不刷新）。
 * @returns {object}
 */
export function removeScheme(caseRecord, schemeId, now) {
  assertCase(caseRecord);
  assertNow(now);
  const next = caseRecord.schemes.filter((s) => s.id !== schemeId);
  if (next.length === caseRecord.schemes.length) {
    return { ...caseRecord };
  }
  return { ...caseRecord, schemes: next, updatedAt: now };
}

/**
 * 重命名案件（不可变）。
 * @returns {object}
 */
export function renameCase(caseRecord, name, now) {
  assertCase(caseRecord);
  assertNow(now);
  const trimmed = String(name || "").trim();
  if (!trimmed) throw new Error("案件名称不能为空");
  return { ...caseRecord, name: trimmed, updatedAt: now };
}

/**
 * 重命名方案（不可变）。
 * @returns {object}
 */
export function renameScheme(caseRecord, schemeId, name, now) {
  assertCase(caseRecord);
  assertNow(now);
  const trimmed = String(name || "").trim();
  if (!trimmed) throw new Error("方案名称不能为空");
  return {
    ...caseRecord,
    schemes: caseRecord.schemes.map((s) =>
      s.id === schemeId ? { ...s, name: trimmed } : s
    ),
    updatedAt: now,
  };
}

/**
 * 多方案对比：以第一个方案为基准，给出各方案指标及相对基准的差额。
 * 单方案时差额为 0 且同时为最大/最小；空数组返回空结构。
 * @param {Array} schemes 方案记录数组
 * @returns {{baseline:string|null, rows:Array}}
 */
export function compareSchemes(schemes) {
  if (!Array.isArray(schemes) || schemes.length === 0) {
    return { baseline: null, rows: [] };
  }
  const baseline = schemes[0];
  const interests = schemes.map((s) => s.summary.totalInterest);
  const maxInterest = Math.max(...interests);
  const minInterest = Math.min(...interests);

  const rows = schemes.map((s) => {
    const interestDiff = s.summary.totalInterest - baseline.summary.totalInterest;
    return {
      id: s.id,
      name: s.name,
      principal: s.summary.principal,
      totalDays: s.summary.totalDays,
      totalInterest: s.summary.totalInterest,
      segmentCount: s.summary.segmentCount,
      daysDiff: s.summary.totalDays - baseline.summary.totalDays,
      interestDiff,
      interestDiffText: round(interestDiff, 2),
      isBaseline: s.id === baseline.id,
      isMaxInterest: s.summary.totalInterest === maxInterest,
      isMinInterest: s.summary.totalInterest === minInterest,
    };
  });
  return { baseline: baseline.id, rows };
}

/**
 * 用最新利率数据重算结果后，与历史快照对比差异。
 * @param {object} scheme 历史方案快照
 * @param {object} freshResult 重算的成功结果
 * @returns {{totalInterestDiff:number, totalInterestDiffText:string, totalDaysDiff:number, segmentCountDiff:number}}
 */
export function diffAgainstSnapshot(scheme, freshResult) {
  assertScheme(scheme);
  const fresh = summarizeResult(freshResult);
  const totalInterestDiff = fresh.totalInterest - scheme.summary.totalInterest;
  return {
    totalInterestDiff,
    totalInterestDiffText: round(totalInterestDiff, 2),
    totalDaysDiff: fresh.totalDays - scheme.summary.totalDays,
    segmentCountDiff: fresh.segmentCount - scheme.summary.segmentCount,
  };
}
