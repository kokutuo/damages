/**
 * 利率数据版本描述（举证文书数据版本号）。
 * 纯函数模块：不依赖 Vue / 浏览器 API，输入内置的 LPR / 央行基准数据集，
 * 输出可写入举证文书的版本描述（数据截止日、期数、来源与内容指纹）。
 *
 * 设计说明：
 * - 数据“版本”以「最新报价/调整日期 + 记录条数 + 来源 + 内容指纹」刻画，
 *   供法庭/审计核对本说明书究竟由哪一份数据集计算生成。
 * - 内容指纹采用 FNV-1a 32-bit（同步、零依赖、浏览器与 Node 行为一致），
 *   仅用于数据集一致性/篡改检出，不属于密码学签名；指纹对记录顺序不敏感
 *   （先按日期升序归一化再哈希），同一数据集无论入参顺序如何指纹恒定。
 */
import { RATE_SOURCE } from "./benchmark.js";

/** 数据集的官方来源名称。 */
const SOURCE_NAME = Object.freeze({
  [RATE_SOURCE.LPR]: "全国银行间同业拆借中心授权公布的贷款市场报价利率（LPR）",
  [RATE_SOURCE.BENCHMARK]: "中国人民银行公告的金融机构人民币贷款基准利率",
});

/** 数据块在文书参数表中的中文标签。 */
const BLOCK_LABEL = Object.freeze({
  [RATE_SOURCE.LPR]: "LPR 数据版本",
  [RATE_SOURCE.BENCHMARK]: "央行基准利率数据版本",
});

/**
 * FNV-1a 32-bit 哈希，返回 8 位大写十六进制串。
 * 规范化后的 JSON 仅含 ASCII 字符（日期、数字与固定键名），charCodeAt 跨环境一致。
 * @param {string} str
 * @returns {string}
 */
export function fnv1a32Hex(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).toUpperCase().padStart(8, "0");
}

/**
 * 将利率记录归一化为与入参顺序无关的规范 JSON：
 * 仅保留 date/oneY/fiveY 三个字段并按日期升序排列。
 * @param {Array<{date:string, oneY:string, fiveY:string}>} records
 * @returns {string}
 */
function canonicalJson(records) {
  const normalized = records
    .map((r) => ({ date: r.date, oneY: r.oneY, fiveY: r.fiveY }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return JSON.stringify(normalized);
}

/**
 * 构建单个利率数据集的版本描述块；空数据集返回 null（调用方据此跳过该体系）。
 * @param {Array} [records]
 * @param {string} kind RATE_SOURCE.lpr / RATE_SOURCE.benchmark
 * @returns {{kind:string, label:string, sourceName:string, count:number,
 *   earliestDate:string, latestDate:string, fingerprint:string}|null}
 */
export function buildRateBlock(records, kind) {
  if (!Array.isArray(records) || records.length === 0) return null;
  const dates = records.map((r) => r.date).sort();
  return {
    kind,
    label: BLOCK_LABEL[kind] || kind,
    sourceName: SOURCE_NAME[kind] || kind,
    count: records.length,
    earliestDate: dates[0],
    latestDate: dates[dates.length - 1],
    fingerprint: `FNV1A32:${fnv1a32Hex(canonicalJson(records))}`,
  };
}

/**
 * 构建 LPR 与央行基准两套数据的版本描述。
 * @param {object} [params]
 * @param {Array} [params.lprArr]
 * @param {Array} [params.benchmarkArr]
 * @returns {{lpr:object|null, benchmark:object|null}}
 */
export function buildRateDataVersion({ lprArr, benchmarkArr } = {}) {
  return {
    lpr: buildRateBlock(lprArr, RATE_SOURCE.LPR),
    benchmark: buildRateBlock(benchmarkArr, RATE_SOURCE.BENCHMARK),
  };
}

/**
 * 把版本描述块渲染为文书中的一行完整表述。
 * @param {object} block buildRateBlock 的非空结果
 * @returns {string}
 */
export function formatRateBlock(block) {
  if (!block) return "";
  return `截至 ${block.latestDate}，共 ${block.count} 期（最早 ${block.earliestDate}）；内容指纹 ${block.fingerprint}；来源：${block.sourceName}`;
}
