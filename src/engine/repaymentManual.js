/**
 * 手动还款分段引擎（纯函数，零 Vue / 浏览器依赖）。
 *
 * 与 repayment.js 的《民法典》第五百六十一条「自动冲抵」模型不同，本模块面向
 * 当事人已自行约定每笔还款分量归属的场景：还款按四个分量手动录入，引擎不做
 * 任何法定顺序冲抵，也不强制四个分量之和等于某个还款总额。
 *
 * 已锁定口径（S-EXT 阶段 B）：
 *   每笔还款 = { date, payPrincipal, payInterest, payPenalty, payCompound }
 *   - 仅「还本金」递减剩余本金并据此切分计息区间；还款日次日起按新本金计息。
 *   - 「还利息 / 还罚息 / 还复利」只抵减各自对应的应计项，得到未付余额，
 *     不影响本金、也不改变利息计提基数（单利只对本金计息）。
 *   - 四个分量可只填部分、缺省按 0，且不校验分量之和。
 *   - 还本金累计不得超过当前剩余本金，杜绝负本金（REPAYMENT_EXCEEDS_PRINCIPAL）。
 *
 * 阶段 B 只计提正常利息（罚息 / 复利的应计在阶段 C 引入），故 payPenalty、
 * payCompound 在本阶段仅如实记录已还金额，其应计额为 0。
 *
 * 天数衔接复用 repayment.js 的半开区间模型：内部计息子区间一律 [start, end)
 * （算头不算尾），仅到 endDate 的尾段按 options.includeEndDate 决定是否含尾日，
 * 保证各子区间天数之和与整段严格守恒、交界日不重复计息。
 */
import { dayjs } from "./date.js";
import {
  DEFAULT_DAY_OPTIONS,
  countDays,
  isSupportedConvention,
} from "./daycount.js";
import { accrueOnPrincipal } from "./repayment.js";

/** 手动还款的四个分量字段（顺序即录入/汇总列序）。 */
export const MANUAL_REPAYMENT_COMPONENTS = Object.freeze([
  "payPrincipal",
  "payInterest",
  "payPenalty",
  "payCompound",
]);

/** 浮点容差：本金超额判定预留，避免十进制小数尾差误判。 */
const EPS = 1e-9;

function fail(code, message) {
  return { ok: false, code, message };
}

function isPosFinite(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0;
}

/**
 * 归一单个分量：空值（null/undefined/空串）按 0，其余转 Number。
 * 非有限数（NaN/Infinity）交由调用方校验拦截。
 */
function toAmount(raw) {
  if (raw === null || raw === undefined || raw === "") return 0;
  return Number(raw);
}

/**
 * 手动还款分段主入口。
 * @param {object} p
 * @param {*} p.principal 初始本金（正数）
 * @param {string} p.startDate 起息日 YYYY-MM-DD
 * @param {string} p.endDate 截止日 YYYY-MM-DD
 * @param {Array<{effectiveDate:string, ratePct:number|string, rateSourceDate?:string, source?:string}>} p.rateSchedule
 *   年化执行利率时间表，按 effectiveDate 升序；首项生效日不得晚于起息日。
 *   利率方式（倍率/加点 BP）由调用方经 buildRepaymentRateSchedule 换算后传入，
 *   本引擎只认 ratePct，保持与 lpr.json 解耦、可独立测试。
 * @param {Array<object>} [p.repayments=[]] 手动还款计划，按日期升序（同日可多笔）
 * @param {object} [p.options] 天数惯例 / 含截止日开关
 * @returns {{ok:true, summary:object, periods:Array, payments:Array, trace:object} | {ok:false, code:string, message:string}}
 */
export function calcManualRepayment({
  principal,
  startDate,
  endDate,
  rateSchedule,
  repayments = [],
  options = {},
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

  // 利率时间表校验（与 repayment.js 同口径）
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

  // 手动还款计划校验与归一
  if (!Array.isArray(repayments)) {
    return fail("INVALID_REPAYMENT", "还款计划须为数组");
  }
  const pays = [];
  let lastPayDate = null;
  for (const rep of repayments) {
    if (!rep || !rep.date || !dayjs(rep.date).isValid()) {
      return fail("INVALID_REPAYMENT", "每笔还款须含有效日期");
    }
    if (
      dayjs(rep.date).isBefore(dayjs(startDate)) ||
      dayjs(rep.date).isAfter(dayjs(endDate))
    ) {
      return fail("INVALID_REPAYMENT", `还款日超出计息区间: ${rep.date}`);
    }
    if (lastPayDate && dayjs(rep.date).isBefore(dayjs(lastPayDate))) {
      return fail("INVALID_REPAYMENT", "还款计划须按日期升序");
    }
    const components = {};
    for (const key of MANUAL_REPAYMENT_COMPONENTS) {
      const amount = toAmount(rep[key]);
      if (!Number.isFinite(amount) || amount < 0) {
        return fail(
          "INVALID_REPAYMENT",
          `还款分量须为非负数值: ${key}（${rep[key]}）`
        );
      }
      components[key] = amount;
    }
    pays.push({ date: rep.date, ...components });
    lastPayDate = rep.date;
  }

  const convention = calcOptions.convention;
  let runningPrincipal = Number(principal);

  // 四类已还合计（分量独立，不做冲抵）
  const paidTotals = {
    payPrincipal: 0,
    payInterest: 0,
    payPenalty: 0,
    payCompound: 0,
  };

  const periods = [];
  const payments = [];
  let totalInterestAccrued = 0;
  let lastDate = startDate;
  // 守恒校验用：按半开区间口径累计的期望天数
  let expectedDays = 0;
  let hasPaymentOnEndDate = false;

  const pushPeriods = (acc) => {
    for (const seg of acc.segments) {
      periods.push({ index: periods.length + 1, ...seg });
    }
    totalInterestAccrued += acc.interest;
    expectedDays += acc.segments.reduce((sum, seg) => sum + seg.days, 0);
  };

  for (const pay of pays) {
    // 1. 计提 [lastDate, pay.date) 半开区间利息（还款日当天起按新本金）
    const acc = accrueOnPrincipal({
      from: lastDate,
      to: pay.date,
      principal: runningPrincipal,
      terminalInclusive: false,
      convention,
      schedule,
    });
    pushPeriods(acc);

    // 2. 仅还本金递减剩余本金；超额拦截杜绝负本金
    const principalBefore = runningPrincipal;
    if (pay.payPrincipal > principalBefore + EPS) {
      return fail(
        "REPAYMENT_EXCEEDS_PRINCIPAL",
        `还款日 ${pay.date} 累计还本金 ${pay.payPrincipal} 超过当前剩余本金 ${principalBefore}`
      );
    }
    const principalAfter = principalBefore - pay.payPrincipal;

    payments.push({
      index: payments.length + 1,
      date: pay.date,
      payPrincipal: pay.payPrincipal,
      payInterest: pay.payInterest,
      payPenalty: pay.payPenalty,
      payCompound: pay.payCompound,
      principalBefore,
      principalAfter,
    });
    for (const key of MANUAL_REPAYMENT_COMPONENTS) {
      paidTotals[key] += pay[key];
    }
    runningPrincipal = principalAfter;
    if (dayjs(pay.date).isSame(dayjs(endDate))) hasPaymentOnEndDate = true;
    lastDate = pay.date;
  }

  // 3. 尾段 [lastDate, endDate]，按调用方口径决定是否含截止日
  const tail = accrueOnPrincipal({
    from: lastDate,
    to: endDate,
    principal: runningPrincipal,
    terminalInclusive: calcOptions.includeEndDate,
    convention,
    schedule,
  });
  pushPeriods(tail);

  // 4. 天数守恒：子段天数之和须等于整区间计数。
  //    若有还款日恰为截止日且含截止日，该日已作为还款边界按新本金起算，
  //    半开口径下尾段不再重复计入这一天，故期望天数相应扣减 1。
  const wholeDays = countDays(startDate, endDate, calcOptions);
  const expectedWholeDays =
    wholeDays - (calcOptions.includeEndDate && hasPaymentOnEndDate ? 1 : 0);
  const periodDays = periods.reduce((sum, seg) => sum + seg.days, 0);
  if (periodDays !== expectedDays || expectedDays !== expectedWholeDays) {
    return fail(
      "DAY_COUNT_MISMATCH",
      `天数守恒校验失败: 子段合计 ${periodDays}，期望 ${expectedWholeDays}`
    );
  }

  const totalRepaid = MANUAL_REPAYMENT_COMPONENTS.reduce(
    (sum, key) => sum + paidTotals[key],
    0
  );
  // 正常利息未付余额 = 应计正常利息 − 已还利息（阶段 B 仅正常利息有应计）
  const interestOutstanding = totalInterestAccrued - paidTotals.payInterest;

  const summary = {
    principal: Number(principal),
    startDate,
    endDate,
    convention,
    includeEndDate: calcOptions.includeEndDate,
    paymentCount: pays.length,
    periodCount: periods.length,
    totalDays: periodDays,
    accruedNormalInterest: totalInterestAccrued,
    paidPrincipal: paidTotals.payPrincipal,
    paidInterest: paidTotals.payInterest,
    paidPenalty: paidTotals.payPenalty,
    paidCompound: paidTotals.payCompound,
    totalRepaid,
    principalOutstanding: runningPrincipal,
    interestOutstanding,
  };

  const trace = {
    kind: "manual_repayment",
    convention,
    includeEndDate: calcOptions.includeEndDate,
    paymentCount: pays.length,
    periodCount: periods.length,
    components: [...MANUAL_REPAYMENT_COMPONENTS],
    formula:
      "每段利息 = 期初剩余本金 × 年化时间分数 × 执行年利率(%) / 100；仅还本金递减本金并切分段，还利息/罚息/复利只抵减对应应计项，不做第五百六十一条自动冲抵",
  };

  return { ok: true, summary, periods, payments, trace };
}
