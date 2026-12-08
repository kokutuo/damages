/**
 * 还款冲抵引擎（纯函数，零 Vue / 浏览器依赖）。
 *
 * 法律依据：《中华人民共和国民法典》第五百六十一条——
 * 债务人在履行主债务外还应当支付利息和实现债权的有关费用，其给付不足以
 * 清偿全部债务的，除当事人另有约定外，按下列顺序履行：
 *   （一）实现债权的有关费用；（二）利息；（三）主债务。
 *
 * 与 lpr.js「恒定本金、按调息分段」模型不同，本模块处理分期还款场景：
 * 每笔还款先冲费用、再冲已计提未付利息、余额冲本金；本金随还款递减，
 * 还款日之后按剩余本金继续计息。利率可随时间分段（由调用方传入归一化的
 * 利率时间表，模块本身不依赖 lpr.json / benchmark.json，保持独立可测）。
 *
 * 天数衔接：内部计息子区间一律采用半开区间 [start, end)（算头不算尾），
 * 仅最末到 endDate 的尾段按调用方 options.includeEndDate 决定是否含尾日，
 * 从而保证各子区间天数之和与整段 countDays 严格守恒、交界日不重复计息。
 */
import { dayjs } from "./date.js";
import {
  DEFAULT_DAY_OPTIONS,
  countDays,
  yearFraction,
  isSupportedConvention,
} from "./daycount.js";
import {
  RATE_MODE,
  resolveEffectiveRate,
} from "./rateMode.js";

/** 第五百六十一条法定冲抵顺序（当事人无另外约定时的默认顺序）。 */
export const ALLOCATION_ORDER = Object.freeze(["expense", "interest", "principal"]);

/** 本模块的法律依据条文名。 */
export const REPAYMENT_BASIS =
  "《中华人民共和国民法典》第五百六十一条";

function fail(code, message) {
  return { ok: false, code, message };
}

function isPosFinite(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0;
}

/**
 * 单步冲抵分配（纯函数，不修改入参余额）。
 * 按 费用 → 利息 → 本金 顺序分配一笔还款，溢缴部分单独计入 overpayment，
 * 不产生负本金。
 * @param {number} amount 本次还款额
 * @param {{expense:number, interest:number, principal:number}} balances 冲抵前余额
 * @returns {{amount:number, toExpense:number, toInterest:number, toPrincipal:number, overpayment:number, balanceAfter:object}}
 */
export function allocatePayment(amount, balances) {
  let remain = Number(amount);
  const before = {
    expense: Number(balances.expense) || 0,
    interest: Number(balances.interest) || 0,
    principal: Number(balances.principal) || 0,
  };

  const toExpense = Math.min(remain, before.expense);
  remain -= toExpense;
  const toInterest = Math.min(remain, before.interest);
  remain -= toInterest;
  const toPrincipal = Math.min(remain, before.principal);
  remain -= toPrincipal;
  const overpayment = remain;

  return {
    amount: Number(amount),
    toExpense,
    toInterest,
    toPrincipal,
    overpayment,
    balanceAfter: {
      expense: before.expense - toExpense,
      interest: before.interest - toInterest,
      principal: before.principal - toPrincipal,
    },
  };
}

/**
 * 在升序利率时间表中取某日适用的利率项（effectiveDate 不晚于该日的最后一项）。
 * @returns {object|undefined}
 */
export function pickRate(schedule, date) {
  let hit;
  for (const item of schedule) {
    if (dayjs(item.effectiveDate).isAfter(dayjs(date))) break;
    hit = item;
  }
  return hit;
}

/**
 * 对恒定本金的一段区间按利率时间表切分并计提利息。
 * 内部各利率子区间用半开区间计数，仅最末子区间采用 terminalInclusive。
 * @returns {{interest:number, segments:Array}}
 */
export function accrueOnPrincipal({
  from,
  to,
  principal,
  terminalInclusive,
  convention,
  schedule,
}) {
  const segments = [];
  if (!dayjs(from).isBefore(dayjs(to))) {
    return { interest: 0, segments };
  }
  let cur = from;
  let total = 0;
  while (dayjs(cur).isBefore(dayjs(to))) {
    const rate = pickRate(schedule, cur);
    // 下一个严格晚于 cur、且不晚于 to 的利率生效日，作为本段切点
    let nextEff = null;
    for (const item of schedule) {
      if (
        dayjs(item.effectiveDate).isAfter(dayjs(cur)) &&
        !dayjs(item.effectiveDate).isAfter(dayjs(to))
      ) {
        nextEff = item.effectiveDate;
        break;
      }
    }
    const segEnd = nextEff || to;
    const isLast = !nextEff;
    const segOptions = { convention, includeEndDate: isLast ? terminalInclusive : false };
    const days = countDays(cur, segEnd, segOptions);
    const fraction = yearFraction(cur, segEnd, segOptions);
    const interest = (principal * fraction * Number(rate.ratePct)) / 100;
    segments.push({
      start: cur,
      end: segEnd,
      days,
      ratePct: Number(rate.ratePct),
      rateSourceDate: rate.rateSourceDate,
      source: rate.source,
      beginningPrincipal: principal,
      interest,
    });
    total += interest;
    cur = segEnd;
  }
  return { interest: total, segments };
}

/**
 * 把 LPR / 央行基准合并时间线（倒序、含 source）适配为还款引擎所需的
 * 升序利率时间表 rateSchedule。
 * 纯函数：不修改入参；仅保留生效日不晚于 endDate 的报价，起息日之前的
 * 历史报价保留用于确定起息日适用利率（pickRate 取不晚于当日的最后一项）。
 * @param {object} p
 * @param {Array<{date:string, oneY:string, fiveY:string, source?:string}>} p.timeline 倒序利率时间线
 * @param {"oneY"|"fiveY"} [p.lprY="oneY"] 适用报价档次
 * @param {string} p.endDate 计息截止日，晚于该日的报价不纳入
 * @param {number} [p.multiplier=1] LPR 倍率，ratePct = 报价 × 倍率
 * @param {"multiplier"|"spread"} [p.rateMode="multiplier"] 利率方式
 * @param {number} [p.spreadBp=0] 加点 BP（spread 模式，ratePct = 报价 + BP/100）
 * @returns {Array<{effectiveDate:string, ratePct:number, rateSourceDate:string, source?:string}>} 升序
 */
export function buildRepaymentRateSchedule({
  timeline,
  lprY = "oneY",
  endDate,
  multiplier = 1,
  rateMode = RATE_MODE.MULTIPLIER,
  spreadBp = 0,
}) {
  const m = Number(multiplier) > 0 ? Number(multiplier) : 1;
  return (timeline || [])
    .filter((item) => dayjs(item.date).isSameOrBefore(dayjs(endDate)))
    .map((item) => ({
      effectiveDate: item.date,
      ratePct: resolveEffectiveRate({
        lpr: item[lprY],
        rateMode,
        multiplier: m,
        spreadBp,
      }),
      rateSourceDate: item.date,
      source: item.source,
    }))
    .sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : 1));
}

/**
 * 分期还款冲抵主入口。
 * @param {object} p
 * @param {*} p.principal 初始本金（正数）
 * @param {string} p.startDate 起息日 YYYY-MM-DD
 * @param {string} p.endDate 截止日 YYYY-MM-DD
 * @param {Array<{effectiveDate:string, ratePct:number|string, rateSourceDate?:string, source?:string}>} p.rateSchedule
 *   年化利率时间表，按 effectiveDate 升序；首项生效日不得晚于起息日
 * @param {Array<{date:string, amount:number|string}>} p.repayments 还款计划，按日期升序
 * @param {Array<{date:string, amount:number|string}>} [p.expenses] 实现债权的有关费用，按日期升序
 * @param {object} [p.options] 天数惯例 / 含截止日开关
 * @returns {{ok:true, summary:object, periods:Array, allocations:Array, trace:object} | {ok:false, code:string, message:string}}
 */
export function calcRepaymentAllocation({
  principal,
  startDate,
  endDate,
  rateSchedule,
  repayments,
  expenses = [],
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

  // 利率时间表校验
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

  // 还款计划校验
  if (!Array.isArray(repayments)) {
    return fail("INVALID_REPAYMENT", "还款计划须为数组");
  }
  const pays = [];
  let lastPayDate = null;
  for (const rep of repayments) {
    if (!rep || !rep.date || !isPosFinite(rep.amount)) {
      return fail("INVALID_REPAYMENT", "每笔还款须含 date 与正的 amount");
    }
    if (dayjs(rep.date).isBefore(dayjs(startDate)) || dayjs(rep.date).isAfter(dayjs(endDate))) {
      return fail("INVALID_REPAYMENT", `还款日超出计息区间: ${rep.date}`);
    }
    if (lastPayDate && dayjs(rep.date).isBefore(dayjs(lastPayDate))) {
      return fail("INVALID_REPAYMENT", "还款计划须按日期升序");
    }
    pays.push({ date: rep.date, amount: Number(rep.amount) });
    lastPayDate = rep.date;
  }

  // 费用校验
  if (!Array.isArray(expenses)) {
    return fail("INVALID_EXPENSE", "费用清单须为数组");
  }
  const costs = [];
  let lastCostDate = null;
  for (const exp of expenses) {
    if (!exp || !exp.date || !isPosFinite(exp.amount)) {
      return fail("INVALID_EXPENSE", "每笔费用须含 date 与正的 amount");
    }
    if (dayjs(exp.date).isBefore(dayjs(startDate)) || dayjs(exp.date).isAfter(dayjs(endDate))) {
      return fail("INVALID_EXPENSE", `费用日超出计息区间: ${exp.date}`);
    }
    if (lastCostDate && dayjs(exp.date).isBefore(dayjs(lastCostDate))) {
      return fail("INVALID_EXPENSE", "费用清单须按日期升序");
    }
    costs.push({ date: exp.date, amount: Number(exp.amount) });
    lastCostDate = exp.date;
  }

  const convention = calcOptions.convention;
  const state = {
    principal: Number(principal),
    interest: 0, // 已计提未清偿利息
    expense: 0, // 未清偿费用
  };
  const periods = [];
  const allocations = [];
  let lastDate = startDate;
  let totalInterestAccrued = 0;
  let interestSettled = 0;
  let expenseSettled = 0;
  let principalSettled = 0;
  let totalOverpayment = 0;
  let costPtr = 0;

  const pushPeriods = (acc) => {
    for (const seg of acc.segments) {
      periods.push({ index: periods.length + 1, ...seg });
    }
  };

  for (const pay of pays) {
    // 1. 入账截至本还款日（含当日）之前发生的费用
    while (costPtr < costs.length && !dayjs(costs[costPtr].date).isAfter(dayjs(pay.date))) {
      state.expense += costs[costPtr].amount;
      costPtr += 1;
    }

    // 2. 计提 [lastDate, pay.date) 半开区间利息（还款日当天起按新本金）
    const acc = accrueOnPrincipal({
      from: lastDate,
      to: pay.date,
      principal: state.principal,
      terminalInclusive: false,
      convention,
      schedule,
    });
    pushPeriods(acc);
    state.interest += acc.interest;
    totalInterestAccrued += acc.interest;

    // 3. 按 费用 → 利息 → 本金 冲抵
    const alloc = allocatePayment(pay.amount, state);
    state.expense = alloc.balanceAfter.expense;
    state.interest = alloc.balanceAfter.interest;
    state.principal = alloc.balanceAfter.principal;
    expenseSettled += alloc.toExpense;
    interestSettled += alloc.toInterest;
    principalSettled += alloc.toPrincipal;
    totalOverpayment += alloc.overpayment;
    allocations.push({
      index: allocations.length + 1,
      date: pay.date,
      ...alloc,
    });

    lastDate = pay.date;
  }

  // 入账最后一笔还款日之后才发生的费用（最终体现为未付费用）
  while (costPtr < costs.length) {
    state.expense += costs[costPtr].amount;
    costPtr += 1;
  }

  // 4. 尾段 [lastDate, endDate]，按调用方口径决定是否含截止日
  const tail = accrueOnPrincipal({
    from: lastDate,
    to: endDate,
    principal: state.principal,
    terminalInclusive: calcOptions.includeEndDate,
    convention,
    schedule,
  });
  pushPeriods(tail);
  state.interest += tail.interest;
  totalInterestAccrued += tail.interest;

  const totalRepaid = pays.reduce((sum, x) => sum + x.amount, 0);
  const totalExpense = costs.reduce((sum, x) => sum + x.amount, 0);

  const summary = {
    principal: Number(principal),
    startDate,
    endDate,
    totalRepaid,
    totalExpense,
    totalInterestAccrued,
    interestSettled,
    interestOutstanding: state.interest,
    expenseSettled,
    expenseOutstanding: state.expense,
    principalSettled,
    principalOutstanding: state.principal,
    totalOverpayment,
  };

  const trace = {
    kind: "repayment_allocation",
    legalBasis: REPAYMENT_BASIS,
    allocationOrder: [...ALLOCATION_ORDER],
    convention,
    includeEndDate: calcOptions.includeEndDate,
    paymentCount: pays.length,
    expenseCount: costs.length,
    periodCount: periods.length,
    formula:
      "每段利息 = 期初剩余本金 × 年化时间分数 × 年利率(%) / 100；还款按 费用→利息→本金 冲抵，还款日次日起按剩余本金计息",
  };

  return { ok: true, summary, periods, allocations, trace };
}
