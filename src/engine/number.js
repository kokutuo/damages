/**
 * 数值工具。
 */

/**
 * 四舍五入并保留 pre 位小数，返回字符串（与历史页面行为保持一致）。
 * 注意：JS 中 ^ 是按位异或而非乘方，10 的 pre 次方必须使用 Math.pow，
 * 否则 10^2 === 8 会导致所有金额舍入错误。
 * @param {number} x 待舍入数值
 * @param {number} [pre=2] 小数位数
 * @returns {string}
 */
export function round(x, pre = 2) {
  const factor = Math.pow(10, pre);
  return (Math.round(x * factor) / factor).toFixed(pre);
}
