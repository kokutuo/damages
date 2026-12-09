/**
 * 罚息 / 复利 / 正常利息组合引擎（纯函数，零 Vue / 浏览器依赖）。
 *
 * 在恒定债权本金（逾期主张本金）上，按统一时间轴同时计提三类费用并分列，
 * 不与阶段 B 的本金摊还模型混用：本金在本引擎内保持恒定，本金递减请走
 * repaymentManual 工作台。
 *
 * 已锁定口径（S-EXT 阶段 C）：
 *   1. 三类费用开关 options.charge = { interest, penalty, compound }，
 *      正常利息默认开启；罚息、复利按需开启，互不影响各自应计。
 *   2. 正常利息：对全部区间按执行利率计提（单利，只对本金）。
 *   3. 罚息：仅逾期段（起算日 >= overdueStartDate）计提，
 *      罚息利率 = 执行利率 × (1 + penaltyMarkup)（默认上浮 0.5，即 1.5 倍），
 *      与正常利息并列、各自独立列示，不在正常利息之上叠加。
 *   4. 复利（仅对正常利息，按月对日结息滚动）：
 *      - 结息日序列 = 起息日每月对日（dayjs add month，月末自然回落），
 *        末个结息周期截至 endDate 按实际天数。
 *      - 每期复利 = 期首「应付未付正常利息余额 U」× 期内 Σ(年化分数 × 执行利率/100)；
 *        期内利率变化则按子区间分别累计后求和。
 *      - 期末 U = 期首 U + 本期正常利息（本引擎不含中途还款抵减）。
 *      - 罚息、复利本身均不进入复利基数，三分列、不相互回灌。
 *
 * 天数衔接沿用半开区间：内部子区间一律 [start, end)（算头不算尾），仅到
 * endDate 的尾段按 options.includeEndDate 决定是否含尾日，保证天数严格守恒。
 */
import { dayjs } from "./date.js";
import {
  DEFAULT_DAY_OPTIONS,
  countDays,
  yearDenominator,
  isSupportedConvention,
} from "./daycount.js";
import { pickRate } from "./repayment.js";

/** 罚息默认上浮比例（执行利率 × (1 + 0.5)）。 */
export const DEFAULT_PENALTY_MARKUP = 0.5;

/** 三类费用默认开关：正常利息开，罚息/复利关。 */
export const DEFAULT_CHARGE = Object.freeze({
  interest: true,
  penalty: false,
  compound: false,
});

function fail(code, message) {
  return { ok: false, code, message };
}

function isPosFinite(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0;
}

/** 归一费用开关：缺项补默认，非布尔值判非法。 */
function normalizeCharge(charge) {
  const merged = { ...DEFAULT_CHARGE, ...(charge || {}) };
  for (const key of Object.keys(DEFAULT_CHARGE)) {
    if (typeof merged[key] !== "boolean") {
      return null;
    }
  }
  return merged;
}

/** 起息日每月对日结息日序列（严格位于 start 与 end 之间，不含两端）。 */
function monthlyAnniversaries(startDate, endDate) {
  const out = [];
  const end = dayjs(endDate);
  let k = 1;
  // 上限保护：对日序列不会超过区间自然月数，k 同时作硬上限避免极端输入死循环
  let d = dayjs(startDate).add(k, "month");
  while (d.isBefore(end) && k <= 1200) {
    out.push(d.format("YYYY-MM-DD"));
    k += 1;
    d = dayjs(startDate).add(k, "month");
  }
  return out;
}

/**
 * 罚息 / 复利组合主入口。
 * @param {object} p
 * @param {*} p.principal 债权本金（正数，计息期内恒定）
 * @param {string} p.startDate 起息日 YYYY-MM-DD
 * @param {string} p.endDate 截止日 YYYY-MM-DD
 * @param {Array<{effectiveDate:string, ratePct:number|string, rateSourceDate?:string, source?:string}>} p.rateSchedule
 *   年化执行利率时间表，按 effectiveDate 升序；首项生效日不得晚于起息日
 * @param {object} [p.options] 天数惯例 / 含截止日开关
 * @param {{interest?:boolean, penalty?:boolean, compound?:boolean}} [p.charge] 三类费用开关
 * @param {string|null} [p.overdueStartDate] 逾期起始日（开启罚息时必填）
 * @param {number} [p.penaltyMarkup=0.5] 罚息上浮比例
 * @returns {{ok:true, summary:object, slices:Array, compoundPeriods:Array, trace:object} | {ok:false, code:string, message:string}}
 */
export function calcPenaltyCompound({
  principal,
  startDate,
  endDate,
  rateSchedule,
  options = {},
  charge = {},
  overdueStartDate = null,
  penaltyMarkup = DEFAULT_PENALTY_MARKUP,
}) {
  const calcOptions = { ...DEFAULT_DAY_OPTIONS, ...options };

  if (!isPosFinite(principal)) {
    return fail("INVALID_PRINCIPAL", "请输入正确的本金（计算基数）");
  }
  if (!startDate || !endDate) {
    return fail("MISSING_DATE", "请选择起算日期和截止日期");
  }
  if (dayjs(startDate).isAfter(dayjs(endDate))) {
    return fail("DATE_ORDER_INVALID", "起算日期不能晚于截止日期");
  }
  if (!isSupportedConvention(calcOptions.convention)) {
    return fail(
      "INVALID_DAY_CONVENTION",
      `不支持的计息惯例: ${calcOptions.convention}`
    );
  }

  const feeCharge = normalizeCharge(charge);
  if (!feeCharge) {
    return fail("INVALID_CHARGE", "费用开关须为布尔值（interest/penalty/compound）");
  }

  // 利率时间表校验（与 repayment 系列同口径）
  if (!Array.isArray(rateSchedule) || rateSchedule.length === 0) {
    return fail("INVALID_RATE_SCHEDULE", "利率时间表不能为空");
  }
  const schedule = [];
  let lastEff = null;
  for (const item of rateSchedule) {
    if (!item || !item.effectiveDate || !isPosFinite(item.ratePct)) {
      return fail(
        "INVALID_RATE_SCHEDULE",
        "利率时间表每项须含 effectiveDate 与正的 ratePct"
      );
    }
    if (lastEff && dayjs(item.effectiveDate).isBefore(dayjs(lastEff))) {
      return fail("INVALID_RATE_SCHEDULE", "利率时间表须按 effectiveDate 升序");
    }
    schedule.push({
      effectiveDate: item.effectiveDate,
      ratePct: Number(item.ratePct),
      rateSourceDate: item.rateSourceDate,
      source: item.source,
    });
    lastEff = item.effectiveDate;
  }
  if (dayjs(schedule[0].effectiveDate).isAfter(dayjs(startDate))) {
    return fail("NO_INITIAL_RATE", "起息日缺少适用的利率（首项生效日晚于起息日）");
  }

  // 罚息参数校验
  const markup = Number(penaltyMarkup);
  if (!Number.isFinite(markup) || markup < 0) {
    return fail("INVALID_PENALTY_MARKUP", "罚息上浮比例须为不小于 0 的数值");
  }
  const penaltyFactor = 1 + markup;
  let overdue = null;
  if (feeCharge.penalty) {
    if (!overdueStartDate || !dayjs(overdueStartDate).isValid()) {
      return fail("INVALID_OVERDUE_DATE", "开启罚息须选择有效的逾期起始日");
    }
    if (
      dayjs(overdueStartDate).isBefore(dayjs(startDate)) ||
      dayjs(overdueStartDate).isAfter(dayjs(endDate))
    ) {
      return fail("INVALID_OVERDUE_DATE", `逾期起始日须在计息区间内: ${overdueStartDate}`);
    }
    overdue = overdueStartDate;
  }

  const convention = calcOptions.convention;
  const denom = yearDenominator(convention);
  const P = Number(principal);

  // 1. 统一时间轴切点：调息日 ∪ 逾期起始日 ∪ 按月对日结息日（含起止端点）
  const cutSet = new Set([startDate, endDate]);
  for (const item of schedule) {
    if (
      dayjs(item.effectiveDate).isAfter(dayjs(startDate)) &&
      !dayjs(item.effectiveDate).isAfter(dayjs(endDate))
    ) {
      cutSet.add(item.effectiveDate);
    }
  }
  if (overdue && dayjs(overdue).isAfter(dayjs(startDate))) {
    cutSet.add(overdue);
  }
  const anniversaries = feeCharge.compound
    ? monthlyAnniversaries(startDate, endDate)
    : [];
  for (const d of anniversaries) cutSet.add(d);

  const cuts = [...cutSet].sort((a, b) => (a < b ? -1 : 1));

  // 2. 基本切片：每片单一利率、单一逾期标志，半开区间计数
  const slices = [];
  let accruedNormal = 0;
  let accruedPenalty = 0;
  let overdueDays = 0;
  for (let i = 0; i < cuts.length - 1; i += 1) {
    const cur = cuts[i];
    const nxt = cuts[i + 1];
    const isLast = i === cuts.length - 2;
    const sliceOptions = {
      convention,
      includeEndDate: isLast ? calcOptions.includeEndDate : false,
    };
    const days = countDays(cur, nxt, sliceOptions);
    const picked = pickRate(schedule, cur);
    const rate = picked.ratePct;
    const fraction = days / denom;
    const isOverdue = Boolean(
      overdue && !dayjs(cur).isBefore(dayjs(overdue))
    );

    const normalInterest = feeCharge.interest
      ? (P * fraction * rate) / 100
      : 0;
    const penaltyInterest =
      feeCharge.penalty && isOverdue
        ? (P * fraction * rate * penaltyFactor) / 100
        : 0;

    if (isOverdue) overdueDays += days;
    accruedNormal += normalInterest;
    accruedPenalty += penaltyInterest;

    slices.push({
      index: slices.length + 1,
      start: cur,
      end: nxt,
      days,
      ratePct: rate,
      source: picked.source || null,
      beginningPrincipal: P,
      isOverdue,
      normalInterest,
      penaltyInterest,
      formulaNormal: `${P} × ${days} × ${rate} / ${denom} / 100`,
      formulaPenalty: isOverdue
        ? `${P} × ${days} × ${rate} × ${penaltyFactor} / ${denom} / 100`
        : null,
    });
  }

  // 3. 天数守恒：切片天数之和须等于整区间计数
  const wholeDays = countDays(startDate, endDate, calcOptions);
  const sliceDays = slices.reduce((sum, s) => sum + s.days, 0);
  if (sliceDays !== wholeDays) {
    return fail(
      "DAY_COUNT_MISMATCH",
      `天数守恒校验失败: 切片合计 ${sliceDays}，期望 ${wholeDays}`
    );
  }

  // 4. 按月复利：结息周期 = 起息日对日序列 + 截止日；周期边界与切片对齐
  const compoundPeriods = [];
  let accruedCompound = 0;
  if (feeCharge.compound) {
    const periodCuts = [startDate, ...anniversaries, endDate];
    let uBegin = 0; // 应付未付正常利息余额（复利基数，仅含正常利息）
    for (let i = 0; i < periodCuts.length - 1; i += 1) {
      const pStart = periodCuts[i];
      const pEnd = periodCuts[i + 1];
      const inPeriod = slices.filter(
        (s) =>
          !dayjs(s.start).isBefore(dayjs(pStart)) &&
          !dayjs(s.end).isAfter(dayjs(pEnd))
      );
      // 期内利率因子 = Σ(年化分数 × 执行利率/100)，利率变化按子区间累计
      const rateFactor = inPeriod.reduce(
        (sum, s) => sum + (s.days / denom) * (s.ratePct / 100),
        0
      );
      const periodDays = inPeriod.reduce((sum, s) => sum + s.days, 0);
      const normalPeriod = inPeriod.reduce(
        (sum, s) => sum + s.normalInterest,
        0
      );
      const compoundInterest = uBegin * rateFactor;
      const uEnd = uBegin + normalPeriod; // 复利/罚息不回灌基数
      accruedCompound += compoundInterest;
      compoundPeriods.push({
        index: compoundPeriods.length + 1,
        start: pStart,
        end: pEnd,
        days: periodDays,
        uBegin,
        rateFactor,
        normalInterest: normalPeriod,
        compoundInterest,
        uEnd,
      });
      uBegin = uEnd;
    }
  }

  const fee = (accrued) => ({ accrued, paid: 0, unpaid: accrued });
  const normalInterest = fee(accruedNormal);
  const penaltyInterest = fee(accruedPenalty);
  const compoundInterest = fee(accruedCompound);
  const totalAccrued = accruedNormal + accruedPenalty + accruedCompound;

  const summary = {
    principal: P,
    startDate,
    endDate,
    convention,
    includeEndDate: calcOptions.includeEndDate,
    charge: { ...feeCharge },
    overdueStartDate: overdue,
    penaltyMarkup: markup,
    penaltyFactor,
    totalDays: sliceDays,
    overdueDays,
    sliceCount: slices.length,
    compoundPeriodCount: compoundPeriods.length,
    normalInterest,
    penaltyInterest,
    compoundInterest,
    totalAccrued,
    totalOutstanding: totalAccrued,
  };

  // 记录本次计息实际引用的利率体系（按切片真正命中的利率项去重保序），
  // 供举证文书数据版本附录裁剪；仅作事实记录，不参与任何计算。
  // 不从完整 schedule 收集，避免把早于起息日、未被任何切片采用的体系误计入。
  const rateSources = [...new Set(slices.map((s) => s.source).filter(Boolean))];

  const trace = {
    kind: "penalty_compound",
    convention,
    includeEndDate: calcOptions.includeEndDate,
    charge: { ...feeCharge },
    overdueStartDate: overdue,
    penaltyMarkup: markup,
    penaltyFactor,
    rateSources,
    sliceCount: slices.length,
    compoundPeriodCount: compoundPeriods.length,
    formula:
      "正常利息=本金×年化分数×执行利率/100；罚息=本金×年化分数×执行利率×(1+上浮)/100（仅逾期段）；" +
      "按月复利=期首未付正常利息余额×期内Σ(年化分数×执行利率/100)，罚息与复利不进复利基数，三费分列",
  };

  return { ok: true, summary, slices, compoundPeriods, trace };
}
