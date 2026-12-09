/**
 * 举证文书（利息计算说明书）数据模型构建。
 * 纯函数模块：输入计息结果与表单/案件元信息，输出结构化文书模型，
 * 不依赖 Vue / 浏览器 API，渲染与打印由组件层负责，可在 Node 中直接单测。
 */
import { round } from "./number.js";
import { yearDenominator } from "./daycount.js";
import { RATE_SOURCE } from "./benchmark.js";
import { formatRateBlock } from "./dataversion.js";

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
 * 利率展示规整：去除浮点运算残留噪声（如 1.1999999999999993 → "1.2"），
 * 最多保留 6 位小数并去掉末尾无意义的零。利息计算仍使用精确浮点，此处仅用于展示。
 * @param {number|string} n
 * @returns {string}
 */
export function formatRate(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return String(n);
  return v.toFixed(6).replace(/\.?0+$/, "");
}

/** 复算最大偏差的人性化展示：小于百万分之一元统一表述，避免科学计数法。 */
export function formatDiff(diff) {
  if (!Number.isFinite(Number(diff))) return "—";
  if (Math.abs(Number(diff)) < 0.000001) return "小于 0.000001";
  return Number(diff).toFixed(6);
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
  const rateMode = trace.rateMode || "multiplier";
  const spreadBp = Number(trace.spreadBp ?? 0);
  const isSpread = rateMode === "spread";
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
        : isSpread
          ? `${principal} × ${seg.days} × ${seg.effectiveRate} / ${denominator} / 100`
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
      rateMode,
      effectiveRate: seg.effectiveRate,
      rateDerivation: traceSeg ? traceSeg.rateDerivation : null,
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
    ...(isSpread
      ? [
          { label: "利率方式", value: "加点 BP（固定点差，随 LPR 浮动）" },
          {
            label: "加点幅度",
            value: `${spreadBp >= 0 ? "+" : "-"}${Math.abs(spreadBp)} BP（执行利率 = 当期 LPR ${spreadBp >= 0 ? "+" : "-"} ${Math.abs(spreadBp)}/100）`,
          },
        ]
      : [{ label: "利率倍率", value: `× ${multiplier}` }]),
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
      : isSpread
        ? `计算口径：单利分段计息，单段利息 = 本金 × 计息天数 × 执行年利率（当期 LPR ${spreadBp >= 0 ? "+" : "-"} ${Math.abs(spreadBp)}/100，%）÷ ${denominator} ÷ 100。`
        : `计算口径：单利分段计息，单段利息 = 本金 × 计息天数 × 适用年利率（%）× 倍率 ÷ ${denominator} ÷ 100。`,
    "舍入说明：金额按四舍五入保留两位小数展示，各段利息按未舍入数值累计后再统一舍入，故分段展示金额之和可能与合计存在 0.01 元以内的尾差。",
    "本说明书仅为利息计算过程的辅助说明，不构成法律意见，最终金额以人民法院生效裁判认定为准。",
  ];

  // 数据版本附录：按分段明细中实际出现的利率体系裁剪（跨改革期会同时含 LPR 与基准）
  const usedSources = [...new Set(result.segments.map((seg) => seg.source || RATE_SOURCE.LPR))];
  const dataVersion = buildDataVersionSection(meta.dataVersion, usedSources);

  return {
    ok: true,
    statement: {
      title: "利息计算说明书",
      generatedAt: isBlank(meta.generatedAt) ? null : String(meta.generatedAt).trim(),
      case: caseInfo,
      rateMode,
      spreadBp,
      parameters,
      segments: statementSegments,
      totals: {
        principal,
        principalText: formatMoney(principal),
        totalDays,
        totalInterest,
        totalInterestText: formatMoney(totalInterest),
      },
      // 无编号附录章节（params 或 text）；调用方未注入 dataVersion 时为 null，弹窗与适配器据此跳过
      dataVersion,
      footnotes,
    },
  };
}

/**
 * 将标准利息计算说明书模型（buildInterestStatement 输出，含反向核对报告）
 * 适配为统一文书 schema，供通用 StatementDialog 渲染与 docx 导出 Word。
 * 仅做字段映射，不改动原模型，标准说明书渲染/打印保持零回归。
 * @param {object} params
 * @param {object} params.statement buildInterestStatement 成功结果的 statement
 * @param {object} [params.reconcileReport] reconcileInterest 的结果
 * @returns {object} 统一 schema 文书 { title, generatedAt, case, sections[] }
 */
export function adaptStandardStatement({ statement, reconcileReport }) {
  const sections = [];

  // 一、计算要素
  sections.push({ heading: "一、计算要素", type: "params", items: statement.parameters || [] });

  // 二、分段计算明细
  const spreadMode = statement.rateMode === "spread";
  const segColumns = [
    { key: "index", label: "序号", align: "center" },
    { key: "start", label: "起算日期" },
    { key: "end", label: "截止日期" },
    { key: "days", label: "天数", align: "center" },
    { key: "rateSourceLabel", label: "利率来源" },
    { key: "rateSourceDateText", label: "公布日期" },
    { key: "rateValue", label: spreadMode ? "LPR(%)" : "年利率(%)", align: "center" },
    {
      key: "multiplierText",
      label: spreadMode ? "执行利率(%)" : "倍率",
      align: "center",
    },
    { key: "formula", label: "计算算式" },
    { key: "interestText", label: "利息(元)", align: "right" },
  ];
  const totals = statement.totals || {};
  const segRows = (statement.segments || []).map((s) => ({
    index: s.index,
    start: s.start,
    end: s.end,
    days: s.days,
    rateSourceLabel: s.rateSourceLabel,
    rateSourceDateText: s.rateSourceDate || "—",
    rateValue: s.rateValue,
    multiplierText: spreadMode ? s.effectiveRate : `× ${s.multiplier}`,
    formula: s.formula,
    interestText: s.interestText,
  }));
  segRows.push({
    index: "合计",
    start: "",
    end: "",
    days: totals.totalDays,
    rateSourceLabel: "",
    rateSourceDateText: "",
    rateValue: "",
    multiplierText: "",
    formula: "",
    interestText: totals.totalInterestText,
  });
  sections.push({ heading: "二、分段计算明细", type: "table", columns: segColumns, rows: segRows });

  // 附：利率数据版本与来源（无编号附录，未注入数据版本时 statement.dataVersion 为 null）
  if (statement.dataVersion) sections.push(statement.dataVersion);

  // 三、说明与依据
  sections.push({ heading: "三、说明与依据", type: "text", lines: statement.footnotes || [] });

  // 四、反向核对
  if (reconcileReport && reconcileReport.ok !== false) {
    const r = reconcileReport;
    const summary = r.summary || {};
    const verdictLine = r.passed
      ? `反向核对通过：${summary.passedChecks} 项检查全部一致；独立复算 ${summary.segmentCount} 段，最大偏差 ${formatDiff(
          summary.maxAbsDiff
        )} 元。`
      : `反向核对发现 ${summary.failedChecks} 项不一致，请以下表标注项为准复核。`;
    const lines = [verdictLine];
    if (r.reconciledAt) lines.push(`核对日期：${r.reconciledAt}`);
    sections.push({ heading: "四、反向核对", type: "text", lines });
    const checkColumns = [
      { key: "label", label: "核对项" },
      { key: "status", label: "结论", align: "center" },
      { key: "detail", label: "说明" },
    ];
    const checkRows = (r.checks || []).map((c) => ({
      label: c.label,
      status: c.skipped ? "跳过" : c.passed ? "通过" : "不一致",
      detail: (c.details && c.details[0]) || "",
    }));
    sections.push({ type: "table", columns: checkColumns, rows: checkRows });
  } else {
    sections.push({ heading: "四、反向核对", type: "text", lines: ["未提供反向核对数据。"] });
  }

  return {
    title: statement.title,
    generatedAt: statement.generatedAt,
    case: statement.case || {},
    sections,
  };
}

/* =========================================================================
 * 专项举证文书（S1-3 法定专项 + S1-4 还款冲抵）
 * 统一输出 schema：{ title, generatedAt, case, sections[], footnotes }
 *   section.type = "params" : items [{label, value, strong?}]   两列要素表
 *   section.type = "table"  : columns [{key,label,width?,align?}] rows [{...}]
 *   section.type = "text"   : lines [string]                    段落文本
 * 渲染与 Word 导出由组件层负责；本层纯函数、零浏览器依赖，可 Node 单测。
 * ========================================================================= */

/** 从 meta 中提取非空的案件首部信息（与标准说明书一致）。 */
function buildCaseInfo(meta = {}) {
  const caseInfo = {};
  if (!isBlank(meta.claimant)) caseInfo.claimant = String(meta.claimant).trim();
  if (!isBlank(meta.respondent)) caseInfo.respondent = String(meta.respondent).trim();
  if (!isBlank(meta.caseNo)) caseInfo.caseNo = String(meta.caseNo).trim();
  return caseInfo;
}

function generatedAtOf(meta = {}) {
  return isBlank(meta.generatedAt) ? null : String(meta.generatedAt).trim();
}

/** 通用免责声明（所有文书共用的最后一条脚注）。 */
const DISCLAIMER_FOOTNOTE =
  "本说明书仅为利息计算过程的辅助说明，不构成法律意见，最终金额以人民法院生效裁判认定为准。";

/** 数据版本附录的固定标题（不带章节序号，避免冲击各文书既有的一/二/三/四编号）。 */
const DATA_VERSION_HEADING = "附：利率数据版本与来源";

/**
 * 依据文书实际引用的利率体系，从数据版本描述中裁剪出附录章节。
 * @param {object} [dataVersion] buildRateDataVersion 的输出；为空则不渲染附录（向后兼容）
 * @param {string[]} usedSources 本文书实际引用的利率体系（RATE_SOURCE 值）
 * @param {string} [noDataSourceNote] 不引用任何报价数据时（如加倍债务）的说明文案
 * @returns {object|null} 统一 schema 章节（params 或 text），无数据可写时返回 null
 */
function buildDataVersionSection(dataVersion, usedSources, noDataSourceNote) {
  if (!dataVersion) return null;
  const items = [];
  if (usedSources.includes(RATE_SOURCE.LPR) && dataVersion.lpr) {
    items.push({ label: dataVersion.lpr.label, value: formatRateBlock(dataVersion.lpr) });
  }
  if (usedSources.includes(RATE_SOURCE.BENCHMARK) && dataVersion.benchmark) {
    items.push({
      label: dataVersion.benchmark.label,
      value: formatRateBlock(dataVersion.benchmark),
    });
  }
  if (items.length > 0) {
    return { heading: DATA_VERSION_HEADING, type: "params", items };
  }
  if (noDataSourceNote) {
    return { heading: DATA_VERSION_HEADING, type: "text", lines: [noDataSourceNote] };
  }
  return null;
}

/**
 * S1-3-1：迟延履行加倍部分债务利息计算说明书。
 * @param {object} params
 * @param {object} params.result calcDoubleDebtInterest 的成功结果
 * @param {object} [params.meta]
 */
export function buildDoubleDebtStatement({ result, meta = {} }) {
  if (!result || result.ok === false) {
    return { ok: false, code: "INVALID_RESULT", message: "加倍利息计算结果无效" };
  }
  const trace = result.trace || {};
  const convention = trace.basis || "ACT/365";
  const parameters = [
    { label: "未清偿金钱债务（元）", value: formatMoney(result.principal) },
    { label: "履行期间届满之日", value: result.startDate },
    { label: "履行完毕之日", value: result.endDate },
    { label: "迟延履行天数", value: `${result.days} 天` },
    { label: "日利率", value: "万分之一点七五" },
    { label: "折算年化利率", value: `${formatRate(result.annualRatePct)}%` },
    { label: "计息惯例", value: describeConvention(convention) },
    {
      label: "截止日是否计入",
      value: trace.includeEndDate === false ? "否（算头不算尾）" : "是（含截止日）",
    },
  ];
  const detailColumns = [
    { key: "start", label: "起算日期" },
    { key: "end", label: "截止日期" },
    { key: "days", label: "天数", align: "center" },
    { key: "dailyRate", label: "日利率", align: "center" },
    { key: "formula", label: "代入算式" },
    { key: "interest", label: "加倍部分利息（元）", align: "right" },
  ];
  const detailRows = [
    {
      start: result.startDate,
      end: result.endDate,
      days: result.days,
      dailyRate: "0.000175",
      formula: result.formula,
      interest: formatMoney(result.interest),
    },
  ];
  const resultParams = [
    { label: "加倍部分债务利息合计（元）", value: formatMoney(result.interest), strong: true },
  ];
  const footnotes = [
    `法律依据：${result.legalBasis}。`,
    "注：本说明书仅计算迟延履行期间的加倍部分债务利息；一般债务利息应依生效法律文书确定的方法另行计算，二者并列、不得在本说明书内相加。",
    "舍入说明：金额按四舍五入保留两位小数展示。",
    DISCLAIMER_FOOTNOTE,
  ];
  // 加倍债务适用法定固定日利率，不引用任何 LPR/基准报价数据，附录显式注明以防误读为遗漏
  const dataVersionSection = buildDataVersionSection(
    meta.dataVersion,
    [],
    "本计算依据法释〔2014〕8号适用法定固定日利率万分之一点七五，不引用 LPR 或央行贷款基准利率报价数据，故无报价数据版本。"
  );
  return {
    ok: true,
    statement: {
      title: "迟延履行加倍部分债务利息计算说明书",
      generatedAt: generatedAtOf(meta),
      case: buildCaseInfo(meta),
      sections: [
        { heading: "一、计算要素", type: "params", items: parameters },
        { heading: "二、计算明细", type: "table", columns: detailColumns, rows: detailRows },
        { heading: "三、计算结果", type: "params", items: resultParams },
        ...(dataVersionSection ? [dataVersionSection] : []),
        { heading: "四、说明与依据", type: "text", lines: footnotes },
      ],
      footnotes,
    },
  };
}

/**
 * S1-3-2：民间借贷四倍 LPR 司法保护上限说明书。
 * @param {object} params
 * @param {object} params.cap getLprFourTimesCap 的成功结果（必填）
 * @param {object} [params.evaluation] evaluatePrivateLendingRate 的成功结果（选填）
 * @param {object} [params.interest] calcLprCapInterest 的成功结果（选填）
 * @param {object} [params.meta]
 */
export function buildLprCapStatement({ cap, evaluation, interest, meta = {} }) {
  if (!cap || cap.ok === false) {
    return { ok: false, code: "INVALID_RESULT", message: "四倍 LPR 上限结果无效" };
  }
  const sections = [];

  // 一、计算要素
  const baseParams = [
    { label: "合同成立日期", value: cap.contractDate },
    { label: "适用一年期 LPR 公布日", value: cap.sourceDate },
    { label: "适用一年期 LPR", value: `${formatRate(cap.oneYearLpr)}%` },
    { label: "司法保护上限（× 4，固定年化）", value: `${formatRate(cap.capRatePct)}%`, strong: true },
  ];
  if (evaluation && evaluation.ok !== false) {
    baseParams.push({ label: "约定年化利率", value: `${formatRate(evaluation.agreedRatePct)}%` });
  }
  if (interest && interest.ok !== false) {
    baseParams.push({ label: "计息本金（元）", value: formatMoney(interest.principal) });
    baseParams.push({ label: "计息起算日期", value: interest.startDate });
    baseParams.push({ label: "计息截止日期", value: interest.endDate });
  }
  sections.push({ heading: "一、计算要素", type: "params", items: baseParams });

  // 二、约定利率合规判定（选填）
  if (evaluation && evaluation.ok !== false) {
    sections.push({
      heading: "二、约定利率合规判定",
      type: "params",
      items: [
        { label: "约定年化利率", value: `${formatRate(evaluation.agreedRatePct)}%` },
        { label: "司法保护上限", value: `${formatRate(evaluation.capRatePct)}%` },
        {
          label: "判定结论",
          value: evaluation.withinCap ? "未超过保护上限，受司法保护" : "超过保护上限，超出部分不予保护",
          strong: true,
        },
        ...(evaluation.withinCap
          ? []
          : [{ label: "超出幅度", value: `${formatRate(evaluation.excessRatePct)}%` }]),
      ],
    });
  }

  // 三、按上限利率计息（选填）
  if (interest && interest.ok !== false) {
    const trace = interest.trace || {};
    sections.push({
      heading: evaluation && evaluation.ok !== false ? "三、按保护上限利率计息" : "二、按保护上限利率计息",
      type: "table",
      columns: [
        { key: "start", label: "起算日期" },
        { key: "end", label: "截止日期" },
        { key: "days", label: "天数", align: "center" },
        { key: "rate", label: "适用年利率", align: "center" },
        { key: "formula", label: "代入算式" },
        { key: "interest", label: "利息（元）", align: "right" },
      ],
      rows: [
        {
          start: interest.startDate,
          end: interest.endDate,
          days: interest.days,
          rate: `${formatRate(interest.capRatePct)}%`,
          formula: interest.formula,
          interest: formatMoney(interest.interest),
        },
      ],
    });
    sections.push({
      heading: "计算结果",
      type: "params",
      items: [{ label: "按上限利率计算利息合计（元）", value: formatMoney(interest.interest), strong: true }],
    });
    // 仅在有计息段时附加口径说明
    sections.push({
      heading: "说明与依据",
      type: "text",
      lines: [
        `法律依据：${cap.legalBasis}。`,
        `计算口径：按合同成立时（${cap.contractDate}）一年期 LPR（${formatRate(cap.oneYearLpr)}%，公布日 ${cap.sourceDate}）的四倍（${formatRate(cap.capRatePct)}%）作为固定年化利率对整段计息，不随后续 LPR 调整分段；利息 = 本金 × 天数 × 年利率（%）÷ ${yearDenominator(trace.basis || "ACT/365")} ÷ 100。`,
        "舍入说明：金额按四舍五入保留两位小数展示。",
        DISCLAIMER_FOOTNOTE,
      ],
    });
  } else {
    sections.push({
      heading: evaluation && evaluation.ok !== false ? "三、说明与依据" : "二、说明与依据",
      type: "text",
      lines: [
        `法律依据：${cap.legalBasis}。`,
        `上限确定：合同成立时（${cap.contractDate}）一年期 LPR 为 ${formatRate(cap.oneYearLpr)}%（公布日 ${cap.sourceDate}），其四倍即 ${formatRate(cap.capRatePct)}% 为司法保护上限；该上限为固定利率，不随后续 LPR 调整而变化。`,
        "舍入说明：金额按四舍五入保留两位小数展示。",
        DISCLAIMER_FOOTNOTE,
      ],
    });
  }

  // 数据版本附录（仅 LPR 体系）：无编号，统一插在末章「说明与依据」之前
  const dataVersionSection = buildDataVersionSection(meta.dataVersion, [RATE_SOURCE.LPR]);
  if (dataVersionSection) sections.splice(sections.length - 1, 0, dataVersionSection);

  return {
    ok: true,
    statement: {
      title: "民间借贷四倍 LPR 司法保护上限说明书",
      generatedAt: generatedAtOf(meta),
      case: buildCaseInfo(meta),
      sections,
      footnotes: sections[sections.length - 1].lines,
    },
  };
}

/**
 * S1-3-3：买卖合同逾期付款损失计算说明书。
 * @param {object} params
 * @param {object} params.result calcSalesContractOverdueInterest 的成功结果
 * @param {object} [params.meta]
 */
export function buildSalesOverdueStatement({ result, meta = {} }) {
  if (!result || result.ok === false) {
    return { ok: false, code: "INVALID_RESULT", message: "买卖加计计算结果无效" };
  }
  const trace = result.trace || {};
  const convention = trace.basis || "ACT/365";
  const parameters = [
    { label: "逾期未付价款（元）", value: formatMoney(result.principal) },
    { label: "违约行为发生日", value: result.breachDate },
    { label: "适用一年期 LPR 公布日", value: result.sourceDate },
    { label: "适用一年期 LPR", value: `${formatRate(result.oneYearLpr)}%` },
    { label: "加计比例", value: `${Math.round(result.surcharge * 100)}%` },
    { label: "加计后年化利率", value: `${formatRate(result.annualRatePct)}%`, strong: true },
    { label: "逾期计息起算日", value: result.startDate },
    { label: "逾期计息截止日", value: result.endDate },
    { label: "计息天数", value: `${result.days} 天` },
    { label: "计息惯例", value: describeConvention(convention) },
    {
      label: "截止日是否计入",
      value: trace.includeEndDate === false ? "否（算头不算尾）" : "是（含截止日）",
    },
  ];
  const footnotes = [
    `法律依据：${result.legalBasis}。`,
    `利率派生：以违约行为发生时（${result.breachDate}）一年期 LPR ${formatRate(result.oneYearLpr)}%（公布日 ${result.sourceDate}）为基础，加计 ${Math.round(
      result.surcharge * 100
    )}%，得年化利率 ${formatRate(result.annualRatePct)}%（${trace.derivation || ""}）。`,
    `计算口径：利息 = 本金 × 天数 × 年利率（%）÷ ${yearDenominator(convention)} ÷ 100。`,
    "舍入说明：金额按四舍五入保留两位小数展示。",
    DISCLAIMER_FOOTNOTE,
  ];
  // 数据版本附录（仅 LPR 体系），插在末章「说明与依据」之前
  const dataVersionSection = buildDataVersionSection(meta.dataVersion, [RATE_SOURCE.LPR]);
  return {
    ok: true,
    statement: {
      title: "买卖合同逾期付款损失计算说明书",
      generatedAt: generatedAtOf(meta),
      case: buildCaseInfo(meta),
      sections: [
        { heading: "一、计算要素", type: "params", items: parameters },
        {
          heading: "二、计算明细",
          type: "table",
          columns: [
            { key: "start", label: "起算日期" },
            { key: "end", label: "截止日期" },
            { key: "days", label: "天数", align: "center" },
            { key: "rate", label: "年利率", align: "center" },
            { key: "formula", label: "代入算式" },
            { key: "interest", label: "逾期付款损失（元）", align: "right" },
          ],
          rows: [
            {
              start: result.startDate,
              end: result.endDate,
              days: result.days,
              rate: `${formatRate(result.annualRatePct)}%`,
              formula: result.formula,
              interest: formatMoney(result.interest),
            },
          ],
        },
        {
          heading: "三、计算结果",
          type: "params",
          items: [{ label: "逾期付款损失合计（元）", value: formatMoney(result.interest), strong: true }],
        },
        ...(dataVersionSection ? [dataVersionSection] : []),
        { heading: "四、说明与依据", type: "text", lines: footnotes },
      ],
      footnotes,
    },
  };
}

/** 还款冲抵分段利率来源的简短标签。 */
function shortSourceLabel(source) {
  if (source === "benchmark") return "央行基准";
  if (source === "lpr") return "LPR";
  return "—";
}

/**
 * S1-4：分期还款冲抵计算说明书（《民法典》第五百六十一条）。
 * @param {object} params
 * @param {object} params.result calcRepaymentAllocation 的成功结果
 * @param {object} [params.meta]
 */
export function buildRepaymentStatement({ result, meta = {} }) {
  if (!result || result.ok === false) {
    return { ok: false, code: "INVALID_RESULT", message: "还款冲抵计算结果无效" };
  }
  const s = result.summary;
  const trace = result.trace || {};
  const convention = trace.convention || "ACT/365";

  const parameters = [
    { label: "初始本金（元）", value: formatMoney(s.principal) },
    { label: "起息日", value: s.startDate },
    { label: "截止日", value: s.endDate },
    { label: "计息惯例", value: describeConvention(convention) },
    {
      label: "截止日是否计入",
      value: trace.includeEndDate === false ? "否（算头不算尾）" : "是（含截止日）",
    },
    { label: "还款笔数", value: `${trace.paymentCount ?? result.allocations.length} 笔` },
    { label: "费用笔数", value: `${trace.expenseCount ?? 0} 笔` },
  ];

  const summaryItems = [
    { label: "累计还款（元）", value: formatMoney(s.totalRepaid) },
    { label: "累计费用（元）", value: formatMoney(s.totalExpense) },
    { label: "累计计提利息（元）", value: formatMoney(s.totalInterestAccrued) },
    { label: "已清偿费用（元）", value: formatMoney(s.expenseSettled) },
    { label: "未付费用（元）", value: formatMoney(s.expenseOutstanding) },
    { label: "已清偿利息（元）", value: formatMoney(s.interestSettled) },
    { label: "未付利息（元）", value: formatMoney(s.interestOutstanding) },
    { label: "已清偿本金（元）", value: formatMoney(s.principalSettled) },
    { label: "剩余本金（元）", value: formatMoney(s.principalOutstanding), strong: true },
    ...(s.totalOverpayment > 0
      ? [{ label: "溢缴（元）", value: formatMoney(s.totalOverpayment) }]
      : []),
  ];

  const allocColumns = [
    { key: "index", label: "序号", align: "center" },
    { key: "date", label: "还款日" },
    { key: "amount", label: "还款额（元）", align: "right" },
    { key: "toExpense", label: "冲费用（元）", align: "right" },
    { key: "toInterest", label: "冲利息（元）", align: "right" },
    { key: "toPrincipal", label: "冲本金（元）", align: "right" },
    { key: "overpayment", label: "溢缴（元）", align: "right" },
  ];
  const allocRows = result.allocations.map((a) => ({
    index: a.index,
    date: a.date,
    amount: formatMoney(a.amount),
    toExpense: formatMoney(a.toExpense),
    toInterest: formatMoney(a.toInterest),
    toPrincipal: formatMoney(a.toPrincipal),
    overpayment: formatMoney(a.overpayment),
  }));

  const periodColumns = [
    { key: "index", label: "序号", align: "center" },
    { key: "start", label: "起算日" },
    { key: "end", label: "截止日" },
    { key: "days", label: "天数", align: "center" },
    { key: "ratePct", label: "年利率（%）", align: "center" },
    { key: "source", label: "来源", align: "center" },
    { key: "beginningPrincipal", label: "期初本金（元）", align: "right" },
    { key: "interest", label: "本段利息（元）", align: "right" },
  ];
  const periodRows = result.periods.map((p) => ({
    index: p.index,
    start: p.start,
    end: p.end,
    days: p.days,
    ratePct: formatRate(p.ratePct),
    source: shortSourceLabel(p.source),
    beginningPrincipal: formatMoney(p.beginningPrincipal),
    interest: formatMoney(p.interest),
  }));

  const orderText = (trace.allocationOrder || [])
    .map((k) => (k === "expense" ? "实现债权的有关费用" : k === "interest" ? "利息" : "主债务（本金）"))
    .join(" → ");

  const footnotes = [
    `法律依据：${trace.legalBasis || "《中华人民共和国民法典》第五百六十一条"}。`,
    `冲抵顺序：${orderText}；还款不足以覆盖全部债务时按上述顺序抵充，溢缴部分不产生负本金。`,
    "计息口径：每笔还款入账后，自还款日次日起按剩余本金继续计息；各计息子区间按调息日切分，天数合计与整段计息区间严格守恒。",
    "舍入说明：金额按四舍五入保留两位小数展示，累计值按未舍入数值计算后统一舍入。",
    DISCLAIMER_FOOTNOTE,
  ];

  // 数据版本附录：按分段计息轨迹中实际出现的利率体系裁剪（可能仅 LPR，也可能跨改革期含基准）
  const usedSources = [...new Set(result.periods.map((p) => p.source).filter(Boolean))];
  const dataVersionSection = buildDataVersionSection(meta.dataVersion, usedSources);

  return {
    ok: true,
    statement: {
      title: "分期还款冲抵计算说明书",
      generatedAt: generatedAtOf(meta),
      case: buildCaseInfo(meta),
      sections: [
        { heading: "一、计算要素", type: "params", items: parameters },
        { heading: "二、汇总", type: "params", items: summaryItems },
        { heading: "三、逐笔冲抵明细", type: "table", columns: allocColumns, rows: allocRows },
        { heading: "四、分段计息轨迹", type: "table", columns: periodColumns, rows: periodRows },
        ...(dataVersionSection ? [dataVersionSection] : []),
        { heading: "五、说明与依据", type: "text", lines: footnotes },
      ],
      footnotes,
    },
  };
}

/** 三费开关的兜底缺省（仅在 trace/summary 均缺失时使用，正常路径不会触发）。 */
const DEFAULT_CHARGE_FALLBACK = Object.freeze({ interest: true, penalty: false, compound: false });

/**
 * S-EXT 阶段 C：罚息 / 复利 / 正常利息组合计算说明书（三费分列）。
 * 输出与其他专项文书一致的统一 schema，供通用 StatementDialog 渲染与 docx 导出，
 * 本层纯函数、零浏览器依赖，可在 Node 中直接单测。
 *
 * @param {object} params
 * @param {object} params.result calcPenaltyCompound 的成功结果（含 summary/slices/compoundPeriods/trace）
 * @param {object} [params.reconcileReport] reconcilePenaltyCompound 的结果（选填，传入则附反向核对章节）
 * @param {object} [params.meta]
 * @returns {{ok:true, statement:object} | {ok:false, code:string, message:string}}
 */
export function buildPenaltyCompoundStatement({ result, reconcileReport = null, meta = {} }) {
  if (
    !result ||
    result.ok === false ||
    !result.trace ||
    result.trace.kind !== "penalty_compound"
  ) {
    return { ok: false, code: "INVALID_RESULT", message: "罚息/复利组合计算结果无效" };
  }

  const sm = result.summary;
  const trace = result.trace;
  const convention = trace.convention || "ACT/365";
  const charge = trace.charge || sm.charge || DEFAULT_CHARGE_FALLBACK;
  // 动态中文章节序号：数据版本附录无编号、反向核对表紧随其文本段，均不占用序号
  const CN = ["一", "二", "三", "四", "五", "六", "七", "八"];
  let secNo = 0;
  const heading = (t) => `${CN[secNo++]}、${t}`;
  const sections = [];

  // 一、计算要素
  const chargeText = [
    `正常利息${charge.interest ? "（开）" : "（关）"}`,
    `罚息${charge.penalty ? "（开）" : "（关）"}`,
    `按月复利${charge.compound ? "（开）" : "（关）"}`,
  ].join("；");
  const parameters = [
    { label: "债权本金（元）", value: formatMoney(sm.principal) },
    { label: "起息日", value: sm.startDate },
    { label: "截止日", value: sm.endDate },
    { label: "计息惯例", value: describeConvention(convention) },
    {
      label: "截止日是否计入",
      value: trace.includeEndDate === false ? "否（算头不算尾）" : "是（含截止日）",
    },
    { label: "计提费用", value: chargeText },
    ...(charge.penalty
      ? [
          { label: "逾期起始日", value: sm.overdueStartDate || "—" },
          { label: "罚息上浮比例", value: formatRate(sm.penaltyMarkup) },
          { label: "罚息因子（1＋上浮）", value: formatRate(sm.penaltyFactor) },
          { label: "逾期天数", value: `${sm.overdueDays} 天` },
        ]
      : []),
    ...(charge.compound
      ? [{ label: "按月结息周期数", value: `${sm.compoundPeriodCount} 个` }]
      : []),
    { label: "计息天数 / 切片数", value: `${sm.totalDays} 天 / ${sm.sliceCount} 段` },
  ];
  sections.push({ heading: heading("计算要素"), type: "params", items: parameters });

  // 二、三费汇总（仅列示已开启的费用，关闭项不计提、不写入）
  const summaryItems = [];
  if (charge.interest) {
    summaryItems.push({ label: "正常利息应计（元）", value: formatMoney(sm.normalInterest.accrued) });
    summaryItems.push({ label: "正常利息未付（元）", value: formatMoney(sm.normalInterest.unpaid) });
  }
  if (charge.penalty) {
    summaryItems.push({ label: "罚息应计（元）", value: formatMoney(sm.penaltyInterest.accrued) });
    summaryItems.push({ label: "罚息未付（元）", value: formatMoney(sm.penaltyInterest.unpaid) });
  }
  if (charge.compound) {
    summaryItems.push({ label: "复利应计（元）", value: formatMoney(sm.compoundInterest.accrued) });
    summaryItems.push({ label: "复利未付（元）", value: formatMoney(sm.compoundInterest.unpaid) });
  }
  summaryItems.push({
    label: "三费合计应计（元）",
    value: formatMoney(sm.totalAccrued),
    strong: true,
  });
  sections.push({ heading: heading("三费汇总"), type: "params", items: summaryItems });

  // 三、逐切片计息轨迹（开启罚息时追加逾期标志与罚息算式/金额列）
  const sliceColumns = [
    { key: "index", label: "序号", align: "center" },
    { key: "start", label: "起算日" },
    { key: "end", label: "截止日" },
    { key: "days", label: "天数", align: "center" },
    { key: "ratePct", label: "执行利率(%)", align: "center" },
  ];
  if (charge.penalty) sliceColumns.push({ key: "overdueText", label: "逾期", align: "center" });
  sliceColumns.push({ key: "formulaNormal", label: "正常利息算式" });
  sliceColumns.push({ key: "normalInterestText", label: "正常利息(元)", align: "right" });
  if (charge.penalty) {
    sliceColumns.push({ key: "formulaPenaltyText", label: "罚息算式" });
    sliceColumns.push({ key: "penaltyInterestText", label: "罚息(元)", align: "right" });
  }
  const sliceRows = result.slices.map((s) => ({
    index: s.index,
    start: s.start,
    end: s.end,
    days: s.days,
    ratePct: formatRate(s.ratePct),
    overdueText: s.isOverdue ? "逾期" : "—",
    formulaNormal: s.formulaNormal,
    normalInterestText: formatMoney(s.normalInterest),
    formulaPenaltyText: s.formulaPenalty || "—",
    penaltyInterestText: formatMoney(s.penaltyInterest),
  }));
  const totalRow = {
    index: "合计",
    start: "",
    end: "",
    days: sm.totalDays,
    ratePct: "",
    formulaNormal: "",
    normalInterestText: formatMoney(sm.normalInterest.accrued),
  };
  if (charge.penalty) {
    totalRow.overdueText = "";
    totalRow.formulaPenaltyText = "";
    totalRow.penaltyInterestText = formatMoney(sm.penaltyInterest.accrued);
  }
  sliceRows.push(totalRow);
  sections.push({
    heading: heading("逐切片计息轨迹"),
    type: "table",
    columns: sliceColumns,
    rows: sliceRows,
  });

  // 四（仅开启复利）、按月结息周期与复利滚动
  if (charge.compound && Array.isArray(result.compoundPeriods) && result.compoundPeriods.length) {
    const periodColumns = [
      { key: "index", label: "序号", align: "center" },
      { key: "start", label: "周期起" },
      { key: "end", label: "周期止" },
      { key: "days", label: "天数", align: "center" },
      { key: "uBeginText", label: "期首U(元)", align: "right" },
      { key: "normalText", label: "本期正常利息(元)", align: "right" },
      { key: "compoundText", label: "本期复利(元)", align: "right" },
      { key: "uEndText", label: "期末U(元)", align: "right" },
    ];
    const periodRows = result.compoundPeriods.map((p) => ({
      index: p.index,
      start: p.start,
      end: p.end,
      days: p.days,
      uBeginText: formatMoney(p.uBegin),
      normalText: formatMoney(p.normalInterest),
      compoundText: formatMoney(p.compoundInterest),
      uEndText: formatMoney(p.uEnd),
    }));
    const periodDays = result.compoundPeriods.reduce((sum, p) => sum + p.days, 0);
    const periodNormal = result.compoundPeriods.reduce((sum, p) => sum + p.normalInterest, 0);
    const periodCompound = result.compoundPeriods.reduce((sum, p) => sum + p.compoundInterest, 0);
    periodRows.push({
      index: "合计",
      start: "",
      end: "",
      days: periodDays,
      uBeginText: "",
      normalText: formatMoney(periodNormal),
      compoundText: formatMoney(periodCompound),
      uEndText: "",
    });
    sections.push({
      heading: heading("按月结息周期与复利滚动"),
      type: "table",
      columns: periodColumns,
      rows: periodRows,
    });
  }

  // 反向核对（文本段占一个编号，紧随的核对表无独立编号）
  if (reconcileReport && reconcileReport.ok !== false) {
    const r = reconcileReport;
    const rsum = r.summary || {};
    const verdictLine = r.passed
      ? `反向核对通过：${rsum.passedChecks} 项检查全部一致（共 ${rsum.totalChecks} 项，跳过 ${rsum.skippedChecks} 项）；独立复算 ${rsum.sliceCount} 个切片、${rsum.compoundPeriodCount} 个结息周期。`
      : `反向核对发现 ${rsum.failedChecks} 项不一致，请以下表标注项为准复核。`;
    const lines = [verdictLine];
    if (r.reconciledAt) lines.push(`核对日期：${r.reconciledAt}`);
    sections.push({ heading: heading("反向核对"), type: "text", lines });
    const checkColumns = [
      { key: "label", label: "核对项" },
      { key: "status", label: "结论", align: "center" },
      { key: "detail", label: "说明" },
    ];
    const checkRows = (r.checks || []).map((c) => ({
      label: c.label,
      status: c.skipped ? "跳过" : c.passed ? "通过" : "不一致",
      detail: (c.details && c.details[0]) || "",
    }));
    sections.push({ type: "table", columns: checkColumns, rows: checkRows });
  }

  // 说明与依据（末章，数据版本附录将插在它之前）
  const footnotes = [
    "三费分列口径：正常利息、罚息、按月复利分别计提、各自列示，互不叠加、不相互回灌。",
    `正常利息：对全部计息区间按执行利率以单利计提，单段利息 = 本金 × 天数 × 执行利率（%）÷ ${yearDenominator(
      convention
    )} ÷ 100。`,
    ...(charge.penalty
      ? [
          `罚息：仅对逾期段（自 ${sm.overdueStartDate} 起，共 ${sm.overdueDays} 天）计提，罚息利率 = 执行利率 × ${formatRate(
            sm.penaltyFactor
          )}（上浮 ${formatRate(sm.penaltyMarkup)}），与正常利息并列、不在其之上叠加。`,
        ]
      : []),
    ...(charge.compound
      ? [
          "按月复利：结息周期取起息日每月对日，每期复利 = 期首应付未付正常利息余额 U × 期内Σ（年化分数 × 执行利率/100）；罚息与复利本身均不进入复利基数，末期 U 恒等于正常利息累计。",
        ]
      : []),
    "舍入说明：金额按四舍五入保留两位小数展示，各类费用按未舍入数值累计后再统一舍入，故分项展示金额之和可能与合计存在 0.01 元以内尾差。",
    DISCLAIMER_FOOTNOTE,
  ];
  sections.push({ heading: heading("说明与依据"), type: "text", lines: footnotes });

  // 数据版本附录：按 trace 实际引用的利率体系裁剪，无编号，插在末章「说明与依据」之前
  const usedSources = Array.isArray(trace.rateSources) ? trace.rateSources : [];
  const dataVersionSection = buildDataVersionSection(meta.dataVersion, usedSources);
  if (dataVersionSection) sections.splice(sections.length - 1, 0, dataVersionSection);

  return {
    ok: true,
    statement: {
      title: "罚息、复利、正常利息组合计算说明书",
      generatedAt: generatedAtOf(meta),
      case: buildCaseInfo(meta),
      sections,
      footnotes,
    },
  };
}
