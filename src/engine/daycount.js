/**
 * 天数计数与计息惯例（Day Count Convention）。
 * 纯函数模块，仅依赖 dayjs，不依赖 Vue / 浏览器 API。
 *
 * 支持三种惯例：
 * - ACT/365：实际天数 / 365（中国司法实践 LPR 计息的默认口径）
 * - ACT/360：实际天数 / 360（部分金融市场惯例）
 * - 30/360 ：每月按 30 天、每年按 360 天（美式 NASD 30/360 规则）
 *
 * includeEndDate 控制起止日取舍：
 * - true  算头又算尾，区间 [start, end] 天数含截止日当天（本项目历史默认）
 * - false 算头不算尾，区间 [start, end) 不含截止日当天
 */
import { dayjs, diffDays } from "./date.js";

export const DAY_CONVENTIONS = Object.freeze({
  ACT_365: "ACT/365",
  ACT_360: "ACT/360",
  "30_360": "30/360",
});

const YEAR_DENOMINATOR = Object.freeze({
  "ACT/365": 365,
  "ACT/360": 360,
  "30/360": 360,
});

export const DEFAULT_DAY_OPTIONS = Object.freeze({
  convention: DAY_CONVENTIONS.ACT_365,
  includeEndDate: true,
});

/**
 * 30/360 规则下两个日期间的天数（美式 NASD 规则，与 Excel DAYS360 一致）：
 * 1. 起息日为 31 号则视为 30 号；
 * 2. 截止日为 31 号且起息日已为 30/31 号，则截止日视为 30 号；
 * 3. 天数 = (Y2-Y1)×360 + (M2-M1)×30 + (D2-D1)。
 * @param {string} start YYYY-MM-DD
 * @param {string} end YYYY-MM-DD
 * @returns {number}
 */
export function thirty360Days(start, end) {
  const d1 = dayjs(start);
  const d2 = dayjs(end);

  let day1 = d1.date();
  let day2 = d2.date();
  if (day1 === 31) day1 = 30;
  if (day2 === 31 && day1 === 30) day2 = 30;

  return (
    (d2.year() - d1.year()) * 360 +
    (d2.month() - d1.month()) * 30 +
    (day2 - day1)
  );
}

/**
 * 按惯例计算计息天数。
 * @param {string} start 分段起算日 YYYY-MM-DD
 * @param {string} end 分段截止日 YYYY-MM-DD
 * @param {{convention?:string, includeEndDate?:boolean}} [options]
 * @returns {number}
 */
export function countDays(start, end, options = {}) {
  const { convention, includeEndDate } = { ...DEFAULT_DAY_OPTIONS, ...options };
  const inclusive = includeEndDate ? 1 : 0;

  if (convention === DAY_CONVENTIONS["30_360"]) {
    return thirty360Days(start, end) + inclusive;
  }
  // ACT/365 与 ACT/360 的分子同为实际天数，差异只在年化分母
  return diffDays(end, start) + inclusive;
}

/**
 * 计息区间对应的年化时间分数（year fraction）。
 * @param {string} start
 * @param {string} end
 * @param {{convention?:string, includeEndDate?:boolean}} [options]
 * @returns {number}
 */
export function yearFraction(start, end, options = {}) {
  const { convention } = { ...DEFAULT_DAY_OPTIONS, ...options };
  const denominator = YEAR_DENOMINATOR[convention];
  if (!denominator) {
    throw new Error(`不支持的计息惯例: ${convention}`);
  }
  return countDays(start, end, options) / denominator;
}

/**
 * 校验惯例标识是否受支持。
 * @param {string} convention
 * @returns {boolean}
 */
export function isSupportedConvention(convention) {
  return Object.prototype.hasOwnProperty.call(YEAR_DENOMINATOR, convention);
}

/**
 * 返回惯例对应的年化天数分母（ACT/365→365，ACT/360 与 30/360→360）。
 * @param {string} convention
 * @returns {number}
 */
export function yearDenominator(convention) {
  const denominator = YEAR_DENOMINATOR[convention];
  if (!denominator) {
    throw new Error(`不支持的计息惯例: ${convention}`);
  }
  return denominator;
}

/**
 * 单段单利利息：本金 × 年化时间分数 × 年利率(%) × 倍率 / 100。
 * @param {object} p
 * @param {number} p.principal 本金
 * @param {string} p.start 分段起算日
 * @param {string} p.end 分段截止日
 * @param {number|string} p.rateValue 年利率百分数（如 3.5 表示 3.5%）
 * @param {number|string} p.multiplier LPR 倍率
 * @param {{convention?:string, includeEndDate?:boolean}} [p.options]
 * @returns {{days:number, yearFraction:number, interest:number}}
 */
export function simpleSegmentInterest({
  principal,
  start,
  end,
  rateValue,
  multiplier,
  options = {},
}) {
  const days = countDays(start, end, options);
  const fraction = yearFraction(start, end, options);
  const interest =
    Number(principal) *
    fraction *
    (Number(rateValue) * Number(multiplier)) /
    100;
  return { days, yearFraction: fraction, interest };
}
