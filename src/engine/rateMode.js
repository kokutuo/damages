/**
 * 执行利率口径（纯函数，零 Vue / 浏览器依赖）。
 *
 * 统一两种「报价利率 → 执行年利率（百分数）」的换算方式，供 lpr.js /
 * repayment.js 等所有计息分支共用，避免多处各算各的导致口径分叉：
 *
 * - multiplier（倍率，历史默认）：执行利率 = LPR 报价 × 倍率
 * - spread（加点 BP，固定点差随 LPR 浮动）：执行利率 = LPR 报价 + BP / 100
 *   其中 1 BP = 0.01 个百分点（即 0.01%），BP 可正可负、全程固定，
 *   LPR 调息时执行利率跟随报价同步浮动。
 */

export const RATE_MODE = Object.freeze({
  MULTIPLIER: "multiplier",
  SPREAD: "spread",
});

export const DEFAULT_RATE_OPTIONS = Object.freeze({
  rateMode: RATE_MODE.MULTIPLIER,
  spreadBp: 0,
});

/**
 * 校验利率模式与加点参数。
 * @param {object} options 计息口径选项
 * @returns {{valid:true, rateMode:string, spreadBp:number} | {valid:false, code:string, message:string}}
 */
export function validateRateMode(options = {}) {
  const rateMode = options.rateMode ?? RATE_MODE.MULTIPLIER;
  if (
    rateMode !== RATE_MODE.MULTIPLIER &&
    rateMode !== RATE_MODE.SPREAD
  ) {
    return {
      valid: false,
      code: "INVALID_RATE_MODE",
      message: `不支持的利率方式: ${rateMode}`,
    };
  }
  if (rateMode === RATE_MODE.SPREAD) {
    const raw = options.spreadBp;
    // 显式拦截空值/空白串：Number("") === 0 是 JS 隐式转换陷阱，
    // 空 BP 必须提示用户填写，不能悄悄当成 0（数值 0 本身合法）
    if (
      raw === "" ||
      raw === null ||
      raw === undefined ||
      (typeof raw === "string" && raw.trim() === "")
    ) {
      return {
        valid: false,
        code: "INVALID_SPREAD_BP",
        message: "请输入正确的加点 BP（可正可负的数值，单位 BP）",
      };
    }
    const spreadBp = Number(raw);
    if (!Number.isFinite(spreadBp)) {
      return {
        valid: false,
        code: "INVALID_SPREAD_BP",
        message: "请输入正确的加点 BP（可正可负的数值，单位 BP）",
      };
    }
    return { valid: true, rateMode, spreadBp };
  }
  return { valid: true, rateMode, spreadBp: Number(options.spreadBp) || 0 };
}

/**
 * 由报价利率计算执行年利率（百分数，如 3.5 表示 3.5%）。
 * @param {object} p
 * @param {number|string} p.lpr 当期 LPR/基准报价（百分数）
 * @param {string} [p.rateMode="multiplier"] 利率方式
 * @param {number|string} [p.multiplier=1] 倍率（multiplier 模式使用）
 * @param {number|string} [p.spreadBp=0] 加点 BP（spread 模式使用）
 * @returns {number} 执行年利率百分数
 */
export function resolveEffectiveRate({
  lpr,
  rateMode = RATE_MODE.MULTIPLIER,
  multiplier = 1,
  spreadBp = 0,
}) {
  const base = Number(lpr);
  if (rateMode === RATE_MODE.SPREAD) {
    return base + Number(spreadBp) / 100;
  }
  return base * Number(multiplier);
}
