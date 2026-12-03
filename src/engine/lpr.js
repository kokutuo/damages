/**
 * LPR 报价筛选、分段计息与同利率段合并。
 * 输入/输出均为普通对象与数组，不依赖 Vue，可在 Node 中直接单测。
 */
import { dayjs } from "./date.js";
import {
  DEFAULT_DAY_OPTIONS,
  countDays,
  isSupportedConvention,
  yearDenominator,
} from "./daycount.js";
import { mergeRateTimeline, RATE_SOURCE } from "./benchmark.js";

/**
 * 选取计息区间适用的 LPR 报价。
 * - withinRange：起息日（不含）之后、截止日（含）之前发生调整的报价
 * - initialLpr：起息日当天适用的报价，即起息日之前（含当天）最近的一次
 * @param {Array<{date:string, oneY:string, fiveY:string}>} lprArr 按日期倒序
 * @param {string} startDate 起息日 YYYY-MM-DD
 * @param {string} endDate 截止日 YYYY-MM-DD
 */
export function selectApplicableLpr(lprArr, startDate, endDate) {
  const withinRange = lprArr.filter((item) => {
    return (
      dayjs(item.date).isSameOrBefore(dayjs(endDate)) &&
      dayjs(item.date).isAfter(dayjs(startDate))
    );
  });
  const initialLpr = lprArr.find((item) => {
    return dayjs(item.date).isSameOrBefore(dayjs(startDate));
  });
  return { withinRange, initialLpr };
}

/**
 * 合并利率相同的相邻分段：截止日期后移、天数与利息累加。
 * 纯函数：不修改入参数组及其元素，返回全新的分段对象数组，
 * 以保证调用方的粒度段（rows）与 trace 不被合并过程污染。
 * 仅适用于单利；复利下相邻段利息不满足可加性，调用方不得合并。
 * 跨利率体系（央行基准 vs LPR）的相邻段即使数值相同也不得合并，
 * 故同时要求 source 一致；无 source 字段的旧数据统一视为 LPR。
 * @param {Array<{total:*,start:string,end:string,days:number,lpr:string,interest:number,source?:string}>} arr
 */
export function mergeLPR(arr) {
  if (arr.length === 0) return arr;

  const sourceOf = (seg) => seg.source || RATE_SOURCE.LPR;
  const result = [{ ...arr[0] }];
  for (let i = 1; i < arr.length; i++) {
    const last = result[result.length - 1];
    if (arr[i].lpr === last.lpr && sourceOf(arr[i]) === sourceOf(last)) {
      last.end = arr[i].end;
      last.days += arr[i].days;
      last.interest += arr[i].interest;
    } else {
      result.push({ ...arr[i] });
    }
  }
  return result;
}

/**
 * 按 LPR 调整日构建分段计息结果。
 * 单利公式（默认，一年天数由计息惯例决定）：
 *   利息 = 本金 × 年化时间分数 × LPR(%) × 倍率 / 100
 * 复利公式（interestType=compound，逐段结转）：
 *   本段利息 = 上期结转本息 × 年化时间分数 × LPR(%) × 倍率 / 100
 *
 * @param {object} params
 * @param {Array} params.lprArr LPR 报价数组（按日期倒序）
 * @param {Array} [params.benchmarkArr] 央行贷款基准利率数组（按日期倒序），
 *   传入后起息日早于 2019-08-20 的区间自动衔接基准利率；缺省时仅按 LPR 计算
 * @param {*} params.total 本金
 * @param {string} params.startDate 起息日
 * @param {string} params.endDate 截止日
 * @param {*} params.rate LPR 倍率
 * @param {"oneY"|"fiveY"} params.lprY 适用报价档次
 * @param {object} [params.options] 计息口径选项
 * @param {"ACT/365"|"ACT/360"|"30/360"} [params.options.convention="ACT/365"]
 * @param {boolean} [params.options.includeEndDate=true] 截止日是否计入
 * @param {"simple"|"compound"} [params.options.interestType="simple"]
 * @returns {{ok:true, rows:Array, segments:Array, trace:object} | {ok:false, code:string, message:string}}
 */
export function buildSegments({
  lprArr,
  benchmarkArr,
  total,
  startDate,
  endDate,
  rate,
  lprY,
  options = {},
}) {
  const calcOptions = { ...DEFAULT_DAY_OPTIONS, ...options };
  const interestType = calcOptions.interestType ?? "simple";

  if (!isSupportedConvention(calcOptions.convention)) {
    return {
      ok: false,
      code: "INVALID_DAY_CONVENTION",
      message: `不支持的计息惯例: ${calcOptions.convention}`,
    };
  }
  if (interestType !== "simple" && interestType !== "compound") {
    return {
      ok: false,
      code: "INVALID_INTEREST_TYPE",
      message: `不支持的计息方式: ${interestType}`,
    };
  }

  // 传入基准利率时合并为统一时间线（每条带来源标记）；缺省则维持纯 LPR 行为
  const timeline =
    Array.isArray(benchmarkArr) && benchmarkArr.length
      ? mergeRateTimeline(lprArr, benchmarkArr)
      : lprArr;

  const { withinRange, initialLpr } = selectApplicableLpr(
    timeline,
    startDate,
    endDate
  );

  if (!initialLpr) {
    return {
      ok: false,
      code: "NO_INITIAL_LPR",
      message: "起息日早于可查询的最早利率记录，无法计算",
    };
  }

  // lprArr 按日期倒序，initialLpr 早于区间内报价，追加在末尾后仍为倒序
  const validLpr = [...withinRange, initialLpr];
  const rows = [];
  const traceSegments = [];
  // 复利模式下逐段结转的本息余额，单利模式下始终等于本金
  let outstanding = Number(total);

  for (let i = validLpr.length - 1; i >= 0; i--) {
    const element = validLpr[i];

    let start = ""; // 起算日期
    let end = ""; // 截至日期

    if (validLpr.length === 1) {
      // 整个区间只有一条适用报价，全程按该利率计算
      start = startDate;
      end = endDate;
    } else if (i === validLpr.length - 1) {
      start = startDate;
      end = dayjs(validLpr[i - 1].date).subtract(1, "day").format("YYYY-MM-DD");
    } else if (i === 0) {
      start = element.date;
      end = endDate;
    } else {
      start = element.date;
      end = dayjs(validLpr[i - 1].date).subtract(1, "day").format("YYYY-MM-DD");
    }

    const lpr = element[lprY];
    // 合并时间线的记录带 source；纯 LPR 旧路径无该字段，兜底为 lpr
    const source = element.source || RATE_SOURCE.LPR;
    // 分段边界首尾相接、无重叠无缺口，统一按含截止日计数；
    // “算头不算尾”是整个计息区间的口径，只在末端分段（end === 截止日）扣减 1 天，
    // 避免对每个分段独立扣减而漏掉内部调息边界日。
    const inclusiveDays = countDays(start, end, {
      ...calcOptions,
      includeEndDate: true,
    });
    const isTerminalSegment = end === endDate;
    const days =
      inclusiveDays -
      (calcOptions.includeEndDate || !isTerminalSegment ? 0 : 1);
    const fraction = days / yearDenominator(calcOptions.convention);
    const interest =
      (outstanding * fraction * Number(lpr) * Number(rate)) / 100;

    rows.push({ total, start, end, days, lpr, interest, source });
    traceSegments.push({
      index: traceSegments.length + 1,
      start,
      end,
      days,
      yearFraction: fraction,
      rateSourceDate: element.date,
      rateSource: source,
      rateKind: lprY,
      rateValue: lpr,
      multiplier: Number(rate),
      basis: calcOptions.convention,
      includeEndDate: calcOptions.includeEndDate,
      formula: buildFormula({
        principal: outstanding,
        days,
        lpr,
        rate,
        convention: calcOptions.convention,
      }),
      interest,
    });

    if (interestType === "compound") {
      outstanding += interest;
    }
  }

  // 复利下相邻同利率段利息不可加，不做合并；单利保持历史合并行为
  const segments =
    interestType === "compound" ? rows.map((row) => ({ ...row })) : mergeLPR(rows);

  const trace = {
    convention: calcOptions.convention,
    includeEndDate: calcOptions.includeEndDate,
    interestType,
    principal: Number(total),
    multiplier: Number(rate),
    lprKind: lprY,
    segments: traceSegments,
    totalInterest: rows.reduce((sum, row) => sum + row.interest, 0),
  };

  return { ok: true, rows, segments, trace };
}

/**
 * 生成单段利息的代入算式文本，供计算说明书/举证报告引用。
 */
function buildFormula({ principal, days, lpr, rate, convention }) {
  const denominator = convention === "ACT/365" ? 365 : 360;
  return `${principal} × ${days} × ${lpr} × ${rate} / ${denominator} / 100`;
}
