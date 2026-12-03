/**
 * 举证文书（利息计算说明书）数据模型构建。
 * 纯函数模块：输入计息结果与表单/案件元信息，输出结构化文书模型，
 * 不依赖 Vue / 浏览器 API，渲染与打印由组件层负责，可在 Node 中直接单测。
 */
import { round } from "./number.js";
import { yearDenominator } from "./daycount.js";
import { RATE_SOURCE } from "./benchmark.js";

/**
 * 判断值是否为空白（null/undefined/空串/纯空格）。
 */
function isBlank(value) {
  return value === null || value === undefined || String(value).trim() === "";
}

/**
 * 金额展示：四舍五入保留两位小数并加千分位。
 * 舍入口径与页面 round 完全一致，仅额外添加千分位分隔符。
 * @param {number} n
 * @returns {string} 如 "1,234,567.89"
 */
export function formatMoney(n) {
  const fixed = round(Number(n), 2);
  const [intPart, decPart] = fixed.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped}.${decPart}`;
}

/**
 * 利率来源体系的中文名称（用于分段明细与脚注）。
 * @param {string} source RATE_SOURCE.lpr / RATE_SOURCE.benchmark
 */
export function describeRateSource(source) {
  if (source === RATE_SOURCE.BENCHMARK) {
    return "中国人民银行金融机构人民币贷款基准利率";
  }
  return "全国银行间同业拆借中心贷款市场报价利率（LPR）";
}

/**
 * 利率档次的中文名称，区分 LPR 与央行基准两套体系。
 * @param {string} source
 * @param {"oneY"|"fiveY"} kind
 */
export function describeRateKind(source, kind) {
  if (source === RATE_SOURCE.BENCHMARK) {
    return kind === "fiveY" ? "五年以上贷款基准利率" : "一年以内（含一年）贷款基准利率";
  }
  return kind === "fiveY" ? "五年期以上 LPR" : "一年期 LPR";
}

/**
 * 计息惯例的中文名称。
 */
export function describeConvention(convention) {
  switch (convention) {
    case "ACT/365":
      return "ACT/365（按实际天数计息，一年按 365 天）";
    case "ACT/360":
      return "ACT/360（按实际天数计息，一年按 360 天）";
    case "30/360":
      return "30/360（每月按 30 天、每年按 360 天）";
    default:
      return String(convention);
  }
}

/**
 * 构建利息计算说明书的结构化数据模型。
 *
 * @param {object} params
 * @param {object} params.result calculateInterest/buildSegments 的成功结果
 *   （含 rows、segments、trace）
 * @param {object} params.form 表单数据 { total, startDate, endDate, rate, lprY, options? }
 * @param {object} [params.meta] 案件与文书元信息，全部可选，留空字段不写入文书
 * @param {string} [params.meta.claimant] 申请人/原告
 * @param {string} [params.meta.respondent] 被申请人/被告
 * @param {string} [params.meta.caseNo] 案号
 * @param {string} [params.meta.generatedAt] 文书生成日期（YYYY-MM-DD），由调用方注入
 * @returns {{ok:true, statement:object} | {ok:false, code:string, message:string}}
 */
export function buildInterestStatement({ result, form, meta = {} }) {
  if (!result || result.ok === false) {
    return {
      ok: false,
      code: "INVALID_RESULT",
      message: "计息结果无效，无法生成计算说明书",
    };
  }
  if (!Array.isArray(result.segments) || result.segments.length === 0) {
    return {
      ok: false,
      code: "EMPTY_RESULT",
      message: "暂无可写入说明书的分段数据，请先完成计算",
    };
  }
  if (!form || isBlank(form.startDate) || isBlank(form.endDate)) {
    return {
      ok: false,
      code: "MISSING_FORM",
      message: "缺少起息日或截止日，无法生成计算说明书",
    };
  }

  const trace = result.trace || {};
  const convention = trace.convention || "ACT/365";
  const denominator = yearDenominator(convention);
  const interestType = trace.interestType || "simple";
  const multiplier = Number(trace.multiplier ?? form.rate ?? 1);
  const principal = Number(trace.principal ?? form.total);

  // trace 段按起算日建索引，供合并后的分段回溯利率公布日与复利算式
  const traceByStart = new Map(
    (trace.segments || []).map((seg) => [seg.start, seg])
  );

  const statementSegments = result.segments.map((seg, idx) => {
    const source = seg.source || RATE_SOURCE.LPR;
    const traceSeg = traceByStart.get(seg.start);
    // 单利下同利率相邻段已合并，合并段可用一条聚合算式等价表达；
    // 复利下段段一一对应，直接采用 trace 中以上期结转本息为基数的算式。
    const formula =
      interestType === "compound" && traceSeg
        ? traceSeg.formula
        : `${principal} × ${seg.days} × ${seg.lpr} × ${multiplier} / ${denominator} / 100`;
    return {
      index: idx + 1,
      start: seg.start,
      end: seg.end,
      days: seg.days,
      rateSource: source,
      rateSourceLabel: describeRateSource(source),
      rateKindLabel: describeRateKind(source, trace.lprKind || form.lprY),
      rateSourceDate: traceSeg ? traceSeg.rateSourceDate : null,
      rateValue: String(seg.lpr),
      multiplier,
      formula,
      interest: seg.interest,
      interestText: formatMoney(seg.interest),
    };
  });

  const totalDays = result.segments.reduce((sum, seg) => sum + seg.days, 0);
  const totalInterest =
    typeof trace.totalInterest === "number"
      ? trace.totalInterest
      : result.segments.reduce((sum, seg) => sum + seg.interest, 0);

  const caseInfo = {};
  if (!isBlank(meta.claimant)) caseInfo.claimant = String(meta.claimant).trim();
  if (!isBlank(meta.respondent)) caseInfo.respondent = String(meta.respondent).trim();
  if (!isBlank(meta.caseNo)) caseInfo.caseNo = String(meta.caseNo).trim();

  const parameters = [
    { label: "计算本金（元）", value: formatMoney(principal) },
    { label: "利息起算日期", value: form.startDate },
    { label: "利息截止日期", value: form.endDate },
    {
      label: "适用利率档次",
      value: form.lprY === "fiveY" ? "五年期以上" : "一年期",
    },
    { label: "利率倍率", value: `× ${multiplier}` },
    { label: "计息惯例", value: describeConvention(convention) },
    {
      label: "截止日是否计入",
      value: trace.includeEndDate === false ? "否（算头不算尾）" : "是（含截止日）",
    },
    {
      label: "计息方式",
      value: interestType === "compound" ? "复利（逐段结转本息）" : "单利",
    },
  ];

  const footnotes = [
    "利率来源：分段明细中已逐段标注适用利率的体系与公布日期；LPR 以全国银行间同业拆借中心授权公布的数据为准，贷款基准利率以中国人民银行公告为准。",
    interestType === "compound"
      ? "计算口径：复利按各段天数占全年的比例逐段计息，每段利息结转计入下段计息基数。"
      : `计算口径：单利分段计息，单段利息 = 本金 × 计息天数 × 适用年利率（%）× 倍率 ÷ ${denominator} ÷ 100。`,
    "舍入说明：金额按四舍五入保留两位小数展示，各段利息按未舍入数值累计后再统一舍入，故分段展示金额之和可能与合计存在 0.01 元以内的尾差。",
    "本说明书仅为利息计算过程的辅助说明，不构成法律意见，最终金额以人民法院生效裁判认定为准。",
  ];

  return {
    ok: true,
    statement: {
      title: "利息计算说明书",
      generatedAt: isBlank(meta.generatedAt) ? null : String(meta.generatedAt).trim(),
      case: caseInfo,
      parameters,
      segments: statementSegments,
      totals: {
        principal,
        principalText: formatMoney(principal),
        totalDays,
        totalInterest,
        totalInterestText: formatMoney(totalInterest),
      },
      footnotes,
    },
  };
}
