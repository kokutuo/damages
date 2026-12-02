/**
 * 日期工具：统一初始化 dayjs 插件并提供计息相关的纯函数。
 * 引擎内所有模块只依赖 dayjs，不依赖 Vue / 浏览器 API。
 */
import dayjs from "dayjs";
// 显式 .js 后缀：webpack 与 Node ESM 均可解析（Node ESM 不允许省略扩展名）
import isSameOrBefore from "dayjs/plugin/isSameOrBefore.js";
import isSameOrAfter from "dayjs/plugin/isSameOrAfter.js";

dayjs.extend(isSameOrBefore);
dayjs.extend(isSameOrAfter);

export { dayjs };

/**
 * 两个日期之间的自然日差值（date1 - date2）。
 * @param {string} date1 较晚日期，格式 YYYY-MM-DD
 * @param {string} date2 较早日期，格式 YYYY-MM-DD
 * @returns {number}
 */
export function diffDays(date1, date2) {
  return dayjs(date1).diff(date2, "day");
}
