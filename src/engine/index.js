/**
 * 计息引擎统一入口。
 * 纯函数模块，不依赖 Vue / 浏览器 API，可被组件与 Node 单测共同复用。
 */
import { buildSegments } from "./lpr.js";

export { dayjs, diffDays } from "./date.js";
export { round } from "./number.js";
export { selectApplicableLpr, mergeLPR, buildSegments } from "./lpr.js";
export { validateFormData } from "./validation.js";
export {
  DAY_CONVENTIONS,
  DEFAULT_DAY_OPTIONS,
  thirty360Days,
  countDays,
  yearFraction,
  yearDenominator,
  isSupportedConvention,
  simpleSegmentInterest,
} from "./daycount.js";

/**
 * 高层入口：表单数据 + LPR 数据 → 分段计息结果。
 * @param {object} params
 * @param {Array} params.lprArr LPR 报价数组（按日期倒序）
 * @param {object} params.form 表单数据
 *   { total, startDate, endDate, rate, lprY, options? }
 * @returns {{ok:true, rows:Array, segments:Array, trace:object} | {ok:false, code:string, message:string}}
 */
export function calculateInterest({ lprArr, form }) {
  return buildSegments({
    lprArr,
    total: form.total,
    startDate: form.startDate,
    endDate: form.endDate,
    rate: form.rate,
    lprY: form.lprY,
    options: form.options,
  });
}
