/**
 * 法定专项计息引擎（纯函数，零 Vue / 浏览器依赖）。
 *
 * 与 lpr.js 的“按调息时间线分段”模型不同，本模块处理三类有专门法律依据、
 * 采用固定利率（或固定日利率）对整个区间计息的法定专项：
 *
 * 1. 迟延履行加倍部分债务利息（法释〔2014〕8号）
 *    固定日利率万分之一点七五，不随 LPR 调整；仅计算“加倍部分”，
 *    一般债务利息由 lpr.js 另行计算，二者依解释第一条并列、不相加在本函数内。
 * 2. 民间借贷四倍 LPR 司法保护上限（民间借贷规定 2020 年修正第二十五条）
 *    上限锚定“合同成立时”一年期 LPR 的四倍，为固定年化利率。
 * 3. 买卖合同逾期付款损失加计（买卖合同解释 2020 年修正第十八条）
 *    以“违约行为发生时”一年期 LPR 为基础加计 30%~50%，为固定年化利率；
 *    2019-08-19 及之前的央行基准旧规则本模块不实现，返回明确错误码。
 */
import { dayjs } from "./date.js";
import {
  DEFAULT_DAY_OPTIONS,
  countDays,
  yearFraction,
  yearDenominator,
  isSupportedConvention,
} from "./daycount.js";
import { isBeforeLprReform } from "./benchmark.js";

/** 加倍部分债务利息日利率：日万分之一点七五。 */
export const DOUBLE_DEBT_DAILY_RATE = 0.000175;
/** 该日利率折算的年化利率（百分数），0.000175 × 365 = 6.3875%。 */
export const DOUBLE_DEBT_ANNUAL_RATE_PCT = DOUBLE_DEBT_DAILY_RATE * 365 * 100;
/** 民间借贷司法保护上限相对一年期 LPR 的倍数。 */
export const LPR_CAP_MULTIPLIER = 4;
/** 买卖合同逾期加计比例区间（30%~50%）。 */
export const SALES_SURCHARGE_MIN = 0.3;
export const SALES_SURCHARGE_MAX = 0.5;
/** 买卖合同加计默认取上限 50%（法院可在 30%~50% 间裁量）。 */
export const DEFAULT_SALES_SURCHARGE = 0.5;

export const LEGAL_BASIS = Object.freeze({
  DOUBLE_DEBT:
    "《最高人民法院关于执行程序中计算迟延履行期间的债务利息适用法律若干问题的解释》（法释〔2014〕8号）第一条",
  LPR_CAP:
    "《最高人民法院关于审理民间借贷案件适用法律若干问题的规定》（2020年修正）第二十五条",
  SALES:
    "《最高人民法院关于审理买卖合同纠纷案件适用法律问题的解释》（2020年修正）第十八条",
});

/**
 * 校验本金、起止日期与计息惯例，返回标准化选项或错误结果。
 * @returns {{calcOptions:object} | {error:object}}
 */
function validateRange({ principal, startDate, endDate, options }) {
  const calcOptions = { ...DEFAULT_DAY_OPTIONS, ...options };
  const principalNum = Number(principal);
  if (
    principal === null ||
    principal === "" ||
    !Number.isFinite(principalNum) ||
    principalNum <= 0
  ) {
    return {
      error: {
        ok: false,
        code: "INVALID_PRINCIPAL",
        message: "请输入正确的本金（计算基数）",
      },
    };
  }
  if (!startDate || !endDate) {
    return {
      error: {
        ok: false,
        code: "MISSING_DATE",
        message: "请选择起算日期和截止日期",
      },
    };
  }
  if (dayjs(startDate).isAfter(dayjs(endDate))) {
    return {
      error: {
        ok: false,
        code: "DATE_ORDER_INVALID",
        message: "起算日期不能晚于截止日期",
      },
    };
  }
  if (!isSupportedConvention(calcOptions.convention)) {
    return {
      error: {
        ok: false,
        code: "INVALID_DAY_CONVENTION",
        message: `不支持的计息惯例: ${calcOptions.convention}`,
      },
    };
  }
  return { calcOptions };
}

/**
 * 取基准日当天适用的最近一次一年期 LPR（倒序数组中首个日期不晚于基准日者）。
 * @param {Array<{date:string, oneY:string}>} lprArr 按日期倒序
 * @param {string} baseDate YYYY-MM-DD
 */
function findApplicableOneYear(lprArr, baseDate) {
  return (lprArr || []).find((item) => item.date <= baseDate);
}

/**
 * 按固定年化利率对整个区间计息（四倍 LPR 与买卖加计的共同原语）。
 * 利息 = 本金 × 年化时间分数 × 年利率(%) / 100
 * @returns {{ok:true, days:number, yearFraction:number, annualRatePct:number, interest:number, formula:string, options:object} | {ok:false, code:string, message:string}}
 */
function calcFixedRateInterest({
  principal,
  annualRatePct,
  startDate,
  endDate,
  options,
}) {
  const v = validateRange({ principal, startDate, endDate, options });
  if (v.error) return v.error;
  const calcOptions = v.calcOptions;

  const rate = Number(annualRatePct);
  if (!Number.isFinite(rate) || rate < 0) {
    return {
      ok: false,
      code: "INVALID_ANNUAL_RATE",
      message: `年化利率非法: ${annualRatePct}`,
    };
  }

  const days = countDays(startDate, endDate, calcOptions);
  const fraction = yearFraction(startDate, endDate, calcOptions);
  const interest = (Number(principal) * fraction * rate) / 100;
  const denominator = yearDenominator(calcOptions.convention);
  // 展示用利率规整到 6 位小数，消除 5.175000000000001 类浮点噪声（不影响利息计算）
  const displayRate = Number(rate.toFixed(6));
  const formula = `${Number(principal)} × ${days} × ${displayRate} / ${denominator} / 100`;
  return {
    ok: true,
    days,
    yearFraction: fraction,
    annualRatePct: rate,
    interest,
    formula,
    options: calcOptions,
  };
}

/**
 * 迟延履行期间的加倍部分债务利息。
 * 加倍部分 = 金钱债务 × 日万分之一点七五 × 迟延履行天数。
 * @param {object} p
 * @param {*} p.principal 尚未清偿的金钱债务（不含一般债务利息、诉讼费等）
 * @param {string} p.startDate 履行期间届满之日（起算日）
 * @param {string} p.endDate 履行完毕之日（截止日）
 * @param {object} [p.options] 天数惯例/含截止日开关
 */
export function calcDoubleDebtInterest({
  principal,
  startDate,
  endDate,
  options = {},
}) {
  const v = validateRange({ principal, startDate, endDate, options });
  if (v.error) return v.error;
  const calcOptions = v.calcOptions;

  const days = countDays(startDate, endDate, calcOptions);
  const interest = Number(principal) * DOUBLE_DEBT_DAILY_RATE * days;
  const formula = `${Number(principal)} × 0.000175 × ${days}`;

  const trace = {
    kind: "double_debt",
    principal: Number(principal),
    startDate,
    endDate,
    days,
    dailyRate: DOUBLE_DEBT_DAILY_RATE,
    annualRatePct: DOUBLE_DEBT_ANNUAL_RATE_PCT,
    basis: calcOptions.convention,
    includeEndDate: calcOptions.includeEndDate,
    formula,
    interest,
    legalBasis: LEGAL_BASIS.DOUBLE_DEBT,
  };
  return {
    ok: true,
    principal: Number(principal),
    startDate,
    endDate,
    days,
    dailyRate: DOUBLE_DEBT_DAILY_RATE,
    annualRatePct: DOUBLE_DEBT_ANNUAL_RATE_PCT,
    interest,
    formula,
    legalBasis: LEGAL_BASIS.DOUBLE_DEBT,
    trace,
  };
}

/**
 * 确定民间借贷四倍 LPR 司法保护上限（年化百分数）。
 * 上限 = 合同成立时一年期 LPR × 4，合同成立于改革前则无法适用。
 * @param {Array} lprArr 一年期 LPR 数组（倒序）
 * @param {string} contractDate 合同成立日 YYYY-MM-DD
 */
export function getLprFourTimesCap(lprArr, contractDate) {
  if (!contractDate) {
    return {
      ok: false,
      code: "MISSING_DATE",
      message: "缺少合同成立日期",
    };
  }
  if (isBeforeLprReform(contractDate)) {
    return {
      ok: false,
      code: "NO_LPR_BEFORE_REFORM",
      message:
        "合同成立于 LPR 改革（2019-08-20）之前，不适用四倍 LPR 上限规则",
    };
  }
  const hit = findApplicableOneYear(lprArr, contractDate);
  if (!hit) {
    return {
      ok: false,
      code: "NO_INITIAL_LPR",
      message: "合同成立日缺少适用的一年期 LPR 报价",
    };
  }
  const oneYearLpr = Number(hit.oneY);
  return {
    ok: true,
    contractDate,
    sourceDate: hit.date,
    oneYearLpr: hit.oneY,
    capRatePct: oneYearLpr * LPR_CAP_MULTIPLIER,
    multiplier: LPR_CAP_MULTIPLIER,
    legalBasis: LEGAL_BASIS.LPR_CAP,
  };
}

/**
 * 按四倍 LPR 上限利率对整个区间计息（固定年化利率，不随后续 LPR 调整分段）。
 * @param {object} p
 * @param {Array} p.lprArr 一年期 LPR 数组（倒序）
 * @param {string} p.contractDate 合同成立日
 * @param {*} p.principal 本金
 * @param {string} p.startDate 计息起算日
 * @param {string} p.endDate 计息截止日
 * @param {object} [p.options] 天数惯例/含截止日开关
 */
export function calcLprCapInterest({
  lprArr,
  contractDate,
  principal,
  startDate,
  endDate,
  options = {},
}) {
  const cap = getLprFourTimesCap(lprArr, contractDate);
  if (!cap.ok) return cap;

  const fixed = calcFixedRateInterest({
    principal,
    annualRatePct: cap.capRatePct,
    startDate,
    endDate,
    options,
  });
  if (!fixed.ok) return fixed;

  const trace = {
    kind: "lpr_cap",
    principal: Number(principal),
    contractDate,
    rateSourceDate: cap.sourceDate,
    oneYearLpr: cap.oneYearLpr,
    multiplier: LPR_CAP_MULTIPLIER,
    capRatePct: cap.capRatePct,
    startDate,
    endDate,
    days: fixed.days,
    yearFraction: fixed.yearFraction,
    basis: fixed.options.convention,
    includeEndDate: fixed.options.includeEndDate,
    formula: fixed.formula,
    interest: fixed.interest,
    legalBasis: LEGAL_BASIS.LPR_CAP,
  };
  return {
    ok: true,
    principal: Number(principal),
    contractDate,
    sourceDate: cap.sourceDate,
    oneYearLpr: cap.oneYearLpr,
    capRatePct: cap.capRatePct,
    startDate,
    endDate,
    days: fixed.days,
    interest: fixed.interest,
    formula: fixed.formula,
    legalBasis: LEGAL_BASIS.LPR_CAP,
    trace,
  };
}

/**
 * 判定约定的民间借贷年化利率是否落在四倍 LPR 保护上限内。
 * @param {Array} lprArr 一年期 LPR 数组（倒序）
 * @param {string} contractDate 合同成立日
 * @param {number|string} agreedAnnualRatePct 约定年化利率（百分数，如 15 表示 15%）
 */
export function evaluatePrivateLendingRate({
  lprArr,
  contractDate,
  agreedAnnualRatePct,
}) {
  const cap = getLprFourTimesCap(lprArr, contractDate);
  if (!cap.ok) return cap;

  const agreed = Number(agreedAnnualRatePct);
  if (!Number.isFinite(agreed) || agreed < 0) {
    return {
      ok: false,
      code: "INVALID_ANNUAL_RATE",
      message: `约定年化利率非法: ${agreedAnnualRatePct}`,
    };
  }
  const withinCap = agreed <= cap.capRatePct + 1e-12;
  return {
    ok: true,
    contractDate,
    sourceDate: cap.sourceDate,
    oneYearLpr: cap.oneYearLpr,
    capRatePct: cap.capRatePct,
    agreedRatePct: agreed,
    withinCap,
    excessRatePct: withinCap ? 0 : agreed - cap.capRatePct,
    legalBasis: LEGAL_BASIS.LPR_CAP,
  };
}

/**
 * 买卖合同逾期付款损失（2019-08-20 后 LPR 新规则）。
 * 年化利率 = 违约行为发生时一年期 LPR ×（1 + 加计比例），比例区间 30%~50%。
 * @param {object} p
 * @param {Array} p.lprArr 一年期 LPR 数组（倒序）
 * @param {*} p.principal 逾期未付价款
 * @param {string} p.breachDate 违约行为发生日
 * @param {string} p.startDate 逾期计息起算日
 * @param {string} p.endDate 逾期计息截止日
 * @param {number} [p.surcharge=0.5] 加计比例（0.3~0.5）
 * @param {object} [p.options] 天数惯例/含截止日开关
 */
export function calcSalesContractOverdueInterest({
  lprArr,
  principal,
  breachDate,
  startDate,
  endDate,
  surcharge = DEFAULT_SALES_SURCHARGE,
  options = {},
}) {
  const surchargeNum = Number(surcharge);
  if (
    !Number.isFinite(surchargeNum) ||
    surchargeNum < SALES_SURCHARGE_MIN - 1e-12 ||
    surchargeNum > SALES_SURCHARGE_MAX + 1e-12
  ) {
    return {
      ok: false,
      code: "INVALID_SURCHARGE",
      message: `加计比例须在 30%~50% 之间，当前: ${surcharge}`,
    };
  }
  if (!breachDate) {
    return {
      ok: false,
      code: "MISSING_DATE",
      message: "缺少违约行为发生日期",
    };
  }
  if (isBeforeLprReform(breachDate)) {
    return {
      ok: false,
      code: "NO_LPR_BEFORE_REFORM",
      message:
        "违约行为发生在 2019-08-19 及之前，应适用央行贷款基准利率旧规则，本功能仅支持 LPR 新规则",
    };
  }
  const hit = findApplicableOneYear(lprArr, breachDate);
  if (!hit) {
    return {
      ok: false,
      code: "NO_INITIAL_LPR",
      message: "违约行为发生日缺少适用的一年期 LPR 报价",
    };
  }

  const baseLpr = Number(hit.oneY);
  const annualRatePct = baseLpr * (1 + surchargeNum);
  const fixed = calcFixedRateInterest({
    principal,
    annualRatePct,
    startDate,
    endDate,
    options,
  });
  if (!fixed.ok) return fixed;

  const displayRate = Number(annualRatePct.toFixed(6));
  const trace = {
    kind: "sales_contract_overdue",
    principal: Number(principal),
    breachDate,
    rateSourceDate: hit.date,
    oneYearLpr: hit.oneY,
    surcharge: surchargeNum,
    derivedRatePct: annualRatePct,
    derivation: `${baseLpr} × (1 + ${surchargeNum}) = ${displayRate}%`,
    startDate,
    endDate,
    days: fixed.days,
    yearFraction: fixed.yearFraction,
    basis: fixed.options.convention,
    includeEndDate: fixed.options.includeEndDate,
    formula: fixed.formula,
    interest: fixed.interest,
    legalBasis: LEGAL_BASIS.SALES,
  };
  return {
    ok: true,
    principal: Number(principal),
    breachDate,
    sourceDate: hit.date,
    oneYearLpr: hit.oneY,
    surcharge: surchargeNum,
    annualRatePct,
    startDate,
    endDate,
    days: fixed.days,
    interest: fixed.interest,
    formula: fixed.formula,
    legalBasis: LEGAL_BASIS.SALES,
    trace,
  };
}
