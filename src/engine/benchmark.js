/**
 * 央行人民币贷款基准利率（2019 年 LPR 改革前）与 LPR 的时间线衔接。
 * 纯函数模块，仅依赖 dayjs，不依赖 Vue / 浏览器 API。
 *
 * 背景：
 * - 2019-08-20 起央行授权全国银行间同业拆借中心公布 LPR，贷款定价基准由
 *   央行贷款基准利率切换为 LPR；此前的合同/债务利息参照央行贷款基准利率。
 * - 央行贷款基准利率自 2015-10-24 后未再调整，故基准数据为静态内置
 *   （src/assets/benchmark.json），不走 update-lpr 自动更新；该脚本也会
 *   主动跳过 2019-08-20 之前的数据，两套数据必须分文件存放。
 *
 * 档次口径（两档简化对齐，与 lpr.json 的 oneY/fiveY 字段同名）：
 * - oneY  ← 一年以内（含一年）档
 * - fiveY ← 五年以上档
 * - 2014-11-22 简并后的“一至五年（含五年）”中间档在本产品中不单独列示。
 */
import { dayjs } from "./date.js";

export const RATE_SOURCE = Object.freeze({
  LPR: "lpr",
  BENCHMARK: "benchmark",
});

/** LPR 改革首报日：当日起适用 LPR，之前适用央行贷款基准利率。 */
export const LPR_REFORM_DATE = "2019-08-20";

/**
 * 将 LPR 与央行基准两条倒序利率序列合并为统一的倒序时间线，
 * 每条记录注入 source 字段（"lpr" / "benchmark"）。
 * 两套数据日期不重叠（基准不晚于 2015-10，LPR 不早于 2019-08）；
 * 若出现同一日期的极端情况，以 LPR 为准（后写入覆盖）。
 * @param {Array<{date:string, oneY:string, fiveY:string}>} lprArr 按日期倒序
 * @param {Array<{date:string, oneY:string, fiveY:string}>} [benchmarkArr] 按日期倒序
 * @returns {Array<{date:string, oneY:string, fiveY:string, source:string}>}
 */
export function mergeRateTimeline(lprArr, benchmarkArr) {
  const map = new Map();
  for (const item of benchmarkArr || []) {
    map.set(item.date, { ...item, source: RATE_SOURCE.BENCHMARK });
  }
  for (const item of lprArr || []) {
    map.set(item.date, { ...item, source: RATE_SOURCE.LPR });
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

/**
 * 给定日期是否早于 LPR 改革日（即处于央行基准利率时期）。
 * @param {string} date YYYY-MM-DD
 * @returns {boolean}
 */
export function isBeforeLprReform(date) {
  return dayjs(date).isBefore(dayjs(LPR_REFORM_DATE));
}
