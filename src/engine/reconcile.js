/**
 * 利息计算反向核对（Reverse Reconciliation）。
 *
 * 不调用正向计息函数 buildSegments，而是从计息结果 trace 中记录的“事实参数”
 * （本金、各段天数、年利率、倍率、计息惯例）与文书纸面算式出发，用独立路径
 * 重新求值，并与正向结果、文书誊写值、原始利率数据逐项 diff，形成可随举证
 * 文书一并提交的自检报告。
 *
 * 纯函数模块，不依赖 Vue / 浏览器 API，可在 Node 中直接单测。
 */
import { dayjs } from "./date.js";
import { countDays, yearDenominator } from "./daycount.js";
import { RATE_SOURCE } from "./benchmark.js";

/** 浮点容差：绝对 1e-6 元（百万分之一元）或相对 1e-9，二者满足其一即视为相等 */
const ABS_EPS = 1e-6;
const REL_EPS = 1e-9;

export const CHECK_ID = Object.freeze({
  STRUCTURE: "STRUCTURE",
  DAY_CONSERVATION: "DAY_CONSERVATION",
  SEGMENT_CONTIGUITY: "SEGMENT_CONTIGUITY",
  SEGMENT_RECALC: "SEGMENT_RECALC",
  FORMULA_EVAL: "FORMULA_EVAL",
  TOTAL_INTEREST: "TOTAL_INTEREST",
  RATE_SOURCE: "RATE_SOURCE",
  STATEMENT_CONSISTENCY: "STATEMENT_CONSISTENCY",
});

function approxEqual(a, b) {
  if (Math.abs(a - b) <= ABS_EPS) return true;
  return Math.abs(a - b) <= REL_EPS * Math.max(Math.abs(a), Math.abs(b));
}

function makeCheck(id, label, passed, extra = {}) {
  return {
    id,
    label,
    passed,
    severity: extra.severity || "error",
    skipped: Boolean(extra.skipped),
    expected: extra.expected ?? null,
    actual: extra.actual ?? null,
    diff: extra.diff ?? null,
    details: extra.details || [],
  };
}

/**
 * 解析并求值纸面算式文本（仅含数字与乘除，左结合），不使用 eval。
 * 支持全角乘号 “×”(U+00D7)、ASCII “*”、字母 “x” 与除号 “/”。
 * 例："100000 × 19 × 3.45 × 1 / 365 / 100"
 * @param {string} text
 * @returns {{ok:true, value:number} | {ok:false, code:string, text:string}}
 */
export function evaluateFormulaText(text) {
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, code: "EMPTY_FORMULA", text };
  }
  const tokens = text.match(/[0-9]+(?:\.[0-9]+)?|[×*/x]/g);
  if (!tokens || tokens.length === 0) {
    return { ok: false, code: "UNPARSEABLE_FORMULA", text };
  }
  let value = null;
  let op = "*";
  for (const token of tokens) {
    if (/^[0-9]/.test(token)) {
      const n = Number(token);
      if (Number.isNaN(n)) {
        return { ok: false, code: "BAD_NUMBER", text, token };
      }
      value = value === null ? n : op === "/" ? value / n : value * n;
    } else {
      op = token === "/" ? "/" : "*";
    }
  }
  if (value === null) {
    return { ok: false, code: "NO_OPERAND", text };
  }
  return { ok: true, value };
}

/**
 * 对一次计息结果执行反向核对。
 *
 * @param {object} params
 * @param {object} params.result buildSegments/calculateInterest 的成功结果（含 trace）
 * @param {object} [params.statement] buildInterestStatement 产出的文书模型，传入则核对誊写一致性
 * @param {Array}  [params.lprArr] LPR 原始数据，传入则回查 LPR 段利率真实性
 * @param {Array}  [params.benchmarkArr] 央行基准原始数据，传入则回查基准段利率真实性
 * @param {object} [params.meta]
 * @param {string} [params.meta.reconciledAt] 核对日期（YYYY-MM-DD），由调用方注入以保持纯函数确定性
 * @returns {{ok:false, code:string, message:string} | {ok:true, passed:boolean, checks:Array, summary:object, reconciledAt:string|null}}
 */
export function reconcileInterest({
  result,
  statement,
  lprArr,
  benchmarkArr,
  meta = {},
} = {}) {
  if (!result || result.ok === false || !result.trace) {
    return {
      ok: false,
      code: "INVALID_RESULT",
      message: "计息结果无效或缺少 trace，无法反向核对",
    };
  }

  const trace = result.trace;
  const granular = Array.isArray(trace.segments) ? trace.segments : [];
  if (granular.length === 0) {
    return {
      ok: false,
      code: "EMPTY_TRACE",
      message: "trace 中没有分段数据，无法反向核对",
    };
  }

  const convention = trace.convention || "ACT/365";
  const denominator = yearDenominator(convention);
  const includeEndDate = trace.includeEndDate !== false;
  const interestType = trace.interestType || "simple";
  const principal = Number(trace.principal);
  const multiplier = Number(trace.multiplier);
  const checks = [];

  // 1. 结构完整性
  const structureOk =
    Number.isFinite(principal) &&
    Number.isFinite(multiplier) &&
    granular.every((s) => Number.isFinite(Number(s.interest)));
  checks.push(
    makeCheck(CHECK_ID.STRUCTURE, "结构完整性", structureOk, {
      details: [
        `计息方式：${interestType === "compound" ? "复利" : "单利"}`,
        `粒度分段数：${granular.length}`,
        `本金：${principal}，倍率：${multiplier}，惯例：${convention}`,
      ],
    })
  );

  // 2. 天数守恒：独立对整段区间重算天数，应等于各段天数之和
  const first = granular[0];
  const last = granular[granular.length - 1];
  const independentDays = countDays(first.start, last.end, {
    convention,
    includeEndDate,
  });
  const summedDays = granular.reduce((sum, s) => sum + s.days, 0);
  checks.push(
    makeCheck(
      CHECK_ID.DAY_CONSERVATION,
      "天数守恒",
      independentDays === summedDays,
      {
        expected: independentDays,
        actual: summedDays,
        diff: summedDays - independentDays,
        details: [
          `独立重算区间 ${first.start} ~ ${last.end} = ${independentDays} 天`,
          `各分段天数合计 = ${summedDays} 天`,
        ],
      }
    )
  );

  // 3. 分段连续性：相邻段首尾相接（下段起算日 = 上段截止日次日）
  const gaps = [];
  for (let i = 1; i < granular.length; i++) {
    const expectedStart = dayjs(granular[i - 1].end).add(1, "day").format("YYYY-MM-DD");
    if (expectedStart !== granular[i].start) {
      gaps.push({
        index: i + 1,
        expectedStart,
        actualStart: granular[i].start,
      });
    }
  }
  checks.push(
    makeCheck(
      CHECK_ID.SEGMENT_CONTIGUITY,
      "分段连续性（无重叠/缺口）",
      gaps.length === 0,
      {
        expected: "相邻段首尾相接",
        actual: gaps.length === 0 ? "连续" : `${gaps.length} 处不连续`,
        details:
          gaps.length === 0
            ? [`${granular.length} 个分段首尾相接，无重叠、无缺口`]
            : gaps.map(
                (g) =>
                  `第 ${g.index} 段应起于 ${g.expectedStart}，实际为 ${g.actualStart}`
              ),
      }
    )
  );

  // 4. 逐段独立复算：单利恒用初始本金；复利逐段结转本息
  const recalcMismatches = [];
  let outstanding = principal;
  let recalculatedTotal = 0;
  let maxAbsDiff = 0;
  granular.forEach((seg, i) => {
    // 优先用 trace 记录的执行年利率（覆盖加点 BP 模式）；
    // 旧 trace 无该字段时回退到 报价×倍率，保持历史兼容
    const hasEffective = Number.isFinite(Number(seg.effectiveRate));
    const segRate = hasEffective
      ? Number(seg.effectiveRate)
      : Number(seg.rateValue) * Number(seg.multiplier);

    // 利率内部一致性：基准报价 + 模式参数必须能推导出记录的执行利率。
    // 仅篡改 rateValue 标注而保留 effectiveRate/利息时，此处与来源回查都会报警。
    if (hasEffective) {
      const mode = seg.rateMode || trace.rateMode || "multiplier";
      const derived =
        mode === "spread"
          ? Number(seg.rateValue) + Number(seg.spreadBp) / 100
          : Number(seg.rateValue) * Number(seg.multiplier);
      if (!approxEqual(derived, Number(seg.effectiveRate))) {
        recalcMismatches.push({
          index: i + 1,
          start: seg.start,
          expected: derived,
          actual: Number(seg.effectiveRate),
          diff: Number(seg.effectiveRate) - derived,
        });
      }
    }

    const expected =
      (outstanding * seg.days * segRate) / denominator / 100;
    maxAbsDiff = Math.max(maxAbsDiff, Math.abs(seg.interest - expected));
    if (!approxEqual(expected, seg.interest)) {
      recalcMismatches.push({
        index: i + 1,
        start: seg.start,
        expected,
        actual: seg.interest,
        diff: seg.interest - expected,
      });
    }
    recalculatedTotal += expected;
    if (interestType === "compound") {
      outstanding += seg.interest;
    }
  });
  checks.push(
    makeCheck(
      CHECK_ID.SEGMENT_RECALC,
      "逐段独立复算利息",
      recalcMismatches.length === 0,
      {
        expected: "各段按公开公式独立重算值",
        actual:
          recalcMismatches.length === 0
            ? "全部一致"
            : `${recalcMismatches.length} 段不一致`,
        details:
          recalcMismatches.length === 0
            ? [
                `${granular.length} 段全部复算一致（${
                  interestType === "compound" ? "含复利本息结转" : "单利固定本金"
                }）`,
              ]
            : recalcMismatches.map(
                (m) =>
                  `第 ${m.index} 段 ${m.start}：期望 ${m.expected}，实际 ${m.actual}，差异 ${m.diff}`
              ),
      }
    )
  );

  // 5. 纸面算式复算：解析 trace 中的算式字符串并求值，应等于该段利息
  const formulaMismatches = [];
  let unparseable = 0;
  granular.forEach((seg, i) => {
    const parsed = evaluateFormulaText(seg.formula);
    if (!parsed.ok) {
      unparseable += 1;
      formulaMismatches.push({ index: i + 1, reason: parsed.code, formula: seg.formula });
      return;
    }
    if (!approxEqual(parsed.value, seg.interest)) {
      formulaMismatches.push({
        index: i + 1,
        expected: parsed.value,
        actual: seg.interest,
        diff: seg.interest - parsed.value,
      });
    }
  });
  checks.push(
    makeCheck(
      CHECK_ID.FORMULA_EVAL,
      "纸面算式独立求值",
      formulaMismatches.length === 0,
      {
        expected: "算式文本求值 = 该段利息",
        actual:
          formulaMismatches.length === 0
            ? "全部一致"
            : `${formulaMismatches.length} 段异常（含 ${unparseable} 个不可解析）`,
        details:
          formulaMismatches.length === 0
            ? [`${granular.length} 条算式文本均可解析且求值一致`]
            : formulaMismatches.map((m) =>
                m.reason
                  ? `第 ${m.index} 段算式不可解析（${m.reason}）：${m.formula}`
                  : `第 ${m.index} 段算式求值 ${m.expected} ≠ 利息 ${m.actual}`
              ),
      }
    )
  );

  // 6. 利息合计：粒度段合计 = trace 总利息；合并视图合计亦应相等
  const granularTotal = granular.reduce((sum, s) => sum + s.interest, 0);
  const mergedTotal = Array.isArray(result.segments)
    ? result.segments.reduce((sum, s) => sum + Number(s.interest), 0)
    : granularTotal;
  const totalOk =
    approxEqual(granularTotal, trace.totalInterest) &&
    approxEqual(mergedTotal, trace.totalInterest);
  checks.push(
    makeCheck(CHECK_ID.TOTAL_INTEREST, "利息合计一致", totalOk, {
      expected: trace.totalInterest,
      actual: granularTotal,
      diff: granularTotal - trace.totalInterest,
      details: [
        `粒度段利息合计 = ${granularTotal}`,
        `合并视图利息合计 = ${mergedTotal}`,
        `trace 总利息 = ${trace.totalInterest}`,
        `独立复算总利息 = ${recalculatedTotal}`,
      ],
    })
  );

  // 7. 利率来源回查：trace 引用的公布日与利率必须能在原始数据中找到且数值一致
  const rateDataProvided = Array.isArray(lprArr) || Array.isArray(benchmarkArr);
  if (!rateDataProvided) {
    checks.push(
      makeCheck(CHECK_ID.RATE_SOURCE, "利率来源回查", true, {
        skipped: true,
        severity: "info",
        details: ["未提供 LPR/基准原始数据，已跳过来源回查"],
      })
    );
  } else {
    const lprMap = new Map((lprArr || []).map((r) => [r.date, r]));
    const benchMap = new Map((benchmarkArr || []).map((r) => [r.date, r]));
    const rateMismatches = [];
    granular.forEach((seg, i) => {
      const map =
        seg.rateSource === RATE_SOURCE.BENCHMARK ? benchMap : lprMap;
      const record = map.get(seg.rateSourceDate);
      if (!record) {
        rateMismatches.push({
          index: i + 1,
          reason: "数据源中无该公布日",
          source: seg.rateSource,
          date: seg.rateSourceDate,
        });
        return;
      }
      const dataValue = String(record[seg.rateKind]);
      if (dataValue !== String(seg.rateValue)) {
        rateMismatches.push({
          index: i + 1,
          reason: "利率数值不一致",
          date: seg.rateSourceDate,
          expected: dataValue,
          actual: seg.rateValue,
        });
      }
    });
    checks.push(
      makeCheck(
        CHECK_ID.RATE_SOURCE,
        "利率来源回查（公布日/数值）",
        rateMismatches.length === 0,
        {
          expected: "各段公布日可在原始数据中定位且利率一致",
          actual:
            rateMismatches.length === 0
              ? "全部一致"
              : `${rateMismatches.length} 段异常`,
          details:
            rateMismatches.length === 0
              ? [`${granular.length} 段引用的利率均与原始数据集一致`]
              : rateMismatches.map((m) =>
                  m.expected
                    ? `第 ${m.index} 段 ${m.date}：数据为 ${m.expected}，引用为 ${m.actual}`
                    : `第 ${m.index} 段 ${m.source} ${m.date}：${m.reason}`
                ),
        }
      )
    );
  }

  // 8. 文书誊写一致性：statement 基于合并视图，逐行比对天数/利率/利息与合计
  if (!statement) {
    checks.push(
      makeCheck(CHECK_ID.STATEMENT_CONSISTENCY, "文书誊写一致性", true, {
        skipped: true,
        severity: "info",
        details: ["未提供文书模型，已跳过誊写核对"],
      })
    );
  } else {
    const stmSegments = statement.segments || [];
    const merged = result.segments || [];
    const rowMismatches = [];
    if (stmSegments.length !== merged.length) {
      rowMismatches.push({
        reason: "分段行数不一致",
        expected: merged.length,
        actual: stmSegments.length,
      });
    }
    stmSegments.forEach((ss, i) => {
      const ms = merged[i];
      if (!ms) return;
      if (ss.days !== ms.days) {
        rowMismatches.push({ index: i + 1, field: "天数", expected: ms.days, actual: ss.days });
      }
      if (String(ss.rateValue) !== String(ms.lpr)) {
        rowMismatches.push({ index: i + 1, field: "年利率", expected: ms.lpr, actual: ss.rateValue });
      }
      if (!approxEqual(Number(ss.interest), Number(ms.interest))) {
        rowMismatches.push({ index: i + 1, field: "利息", expected: ms.interest, actual: ss.interest });
      }
    });
    const totalsOk =
      statement.totals &&
      statement.totals.totalDays === summedDays &&
      approxEqual(Number(statement.totals.totalInterest), trace.totalInterest);
    if (!totalsOk) {
      rowMismatches.push({
        reason: "合计不一致",
        expectedDays: summedDays,
        actualDays: statement.totals && statement.totals.totalDays,
        expectedInterest: trace.totalInterest,
        actualInterest: statement.totals && statement.totals.totalInterest,
      });
    }
    checks.push(
      makeCheck(
        CHECK_ID.STATEMENT_CONSISTENCY,
        "文书誊写一致性",
        rowMismatches.length === 0,
        {
          expected: "文书各段与合计均与计息结果一致",
          actual:
            rowMismatches.length === 0
              ? "全部一致"
              : `${rowMismatches.length} 处不一致`,
          details:
            rowMismatches.length === 0
              ? [`文书 ${stmSegments.length} 行分段及合计誊写无误`]
              : rowMismatches.map((m) => JSON.stringify(m)),
        }
      )
    );
  }

  const failedChecks = checks.filter((c) => !c.skipped && !c.passed);
  const skippedChecks = checks.filter((c) => c.skipped);
  const summary = {
    totalChecks: checks.length,
    passedChecks: checks.filter((c) => !c.skipped && c.passed).length,
    failedChecks: failedChecks.length,
    skippedChecks: skippedChecks.length,
    segmentCount: granular.length,
    totalDays: summedDays,
    totalInterest: trace.totalInterest,
    recalculatedTotalInterest: recalculatedTotal,
    maxAbsDiff,
  };

  return {
    ok: true,
    passed: failedChecks.length === 0,
    checks,
    summary,
    reconciledAt: meta.reconciledAt ? String(meta.reconciledAt) : null,
  };
}
