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
  RATE_MODE,
  DEFAULT_RATE_OPTIONS,
  validateRateMode,
  resolveEffectiveRate,
} from "./rateMode.js";
export {
  RATE_SOURCE,
  LPR_REFORM_DATE,
  mergeRateTimeline,
  isBeforeLprReform,
} from "./benchmark.js";
export {
  DOUBLE_DEBT_DAILY_RATE,
  DOUBLE_DEBT_ANNUAL_RATE_PCT,
  LPR_CAP_MULTIPLIER,
  SALES_SURCHARGE_MIN,
  SALES_SURCHARGE_MAX,
  DEFAULT_SALES_SURCHARGE,
  LEGAL_BASIS,
  calcDoubleDebtInterest,
  getLprFourTimesCap,
  calcLprCapInterest,
  evaluatePrivateLendingRate,
  calcSalesContractOverdueInterest,
} from "./statutory.js";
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
export {
  buildInterestStatement,
  buildDoubleDebtStatement,
  buildLprCapStatement,
  buildSalesOverdueStatement,
  buildRepaymentStatement,
  buildPenaltyCompoundStatement,
  adaptStandardStatement,
  formatMoney,
  formatRate,
  formatDiff,
  describeRateSource,
  describeRateKind,
  describeConvention,
} from "./document.js";
export { buildStatementDocument, statementToDocxBuffer } from "./docx.js";
export {
  buildRateDataVersion,
  buildRateBlock,
  formatRateBlock,
  fnv1a32Hex,
} from "./dataversion.js";
export {
  CASELIB_SCHEMA_VERSION,
  STANDARD_SCHEME_KIND,
  isCaseRecord,
  summarizeResult,
  createCase,
  createScheme,
  addScheme,
  removeScheme,
  renameCase,
  renameScheme,
  compareSchemes,
  diffAgainstSnapshot,
} from "./caselib.js";
export {
  BATCH_TEMPLATE_HEADERS,
  BATCH_SUMMARY_HEADERS,
  DEFAULT_BATCH_OPTIONS,
  locateBatchColumns,
  mapBatchRow,
  isEmptyBatchRow,
  parseBatchAoa,
  normalizeDateString,
  normalizeTermType,
  computeBatchItem,
  computeBatch,
  buildBatchSummary,
  termLabelOf,
} from "./batch.js";
export {
  reconcileInterest,
  reconcilePenaltyCompound,
  evaluateFormulaText,
  CHECK_ID,
} from "./reconcile.js";
export {
  calcRepaymentAllocation,
  allocatePayment,
  buildRepaymentRateSchedule,
  ALLOCATION_ORDER,
  REPAYMENT_BASIS,
} from "./repayment.js";
export {
  calcManualRepayment,
  MANUAL_REPAYMENT_COMPONENTS,
} from "./repaymentManual.js";
export {
  calcPenaltyCompound,
  DEFAULT_CHARGE,
  DEFAULT_PENALTY_MARKUP,
} from "./penaltyCompound.js";

/**
 * 高层入口：表单数据 + 利率数据 → 分段计息结果。
 * @param {object} params
 * @param {Array} params.lprArr LPR 报价数组（按日期倒序）
 * @param {Array} [params.benchmarkArr] 央行贷款基准利率数组（按日期倒序），
 *   传入后起息日早于 2019-08-20 的区间自动衔接基准利率
 * @param {object} params.form 表单数据
 *   { total, startDate, endDate, rate, lprY, options? }
 * @returns {{ok:true, rows:Array, segments:Array, trace:object} | {ok:false, code:string, message:string}}
 */
export function calculateInterest({ lprArr, benchmarkArr, form }) {
  return buildSegments({
    lprArr,
    benchmarkArr,
    total: form.total,
    startDate: form.startDate,
    endDate: form.endDate,
    rate: form.rate,
    lprY: form.lprY,
    options: form.options,
  });
}
