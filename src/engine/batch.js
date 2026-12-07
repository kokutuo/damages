/**
 * 批量计息领域层（纯函数）。
 * 负责批量模板的列定位、行映射、日期/期限归一化、逐行校验与计息、汇总二维表构造，
 * 不依赖 Vue / DOM / SheetJS，可在 Node 单测中直接使用。
 * Excel 文件的读取与工作簿生成见 src/utils/batchExcel.js（唯一接触 XLSX 的层）。
 *
 * 口径约定：批量仅支持标准分段计息，固定 ACT/365 + 含截止日 + 单利，
 * 与页面默认表单及 S3 案件库首期范围逐分等价。
 */
import { dayjs } from "./date.js";
import { round } from "./number.js";
import { validateFormData } from "./validation.js";
import { buildSegments } from "./lpr.js";
import { summarizeResult } from "./caselib.js";

/** 批量模板固定表头（首行，按此定位列；顺序即模板列序）。 */
export const BATCH_TEMPLATE_HEADERS = [
  "案件标识",
  "本金(元)",
  "利息起算日期",
  "利息截止日期",
  "LPR倍率",
  "期限类型",
];

/** 汇总结果表头。 */
export const BATCH_SUMMARY_HEADERS = [
  "案件标识",
  "本金(元)",
  "利息起算日期",
  "利息截止日期",
  "LPR倍率",
  "期限类型",
  "总天数",
  "总利息(元)",
  "分段数",
  "状态",
  "失败原因",
];

/** 批量固定计息口径（与页面默认值一致）。 */
export const DEFAULT_BATCH_OPTIONS = {
  convention: "ACT/365",
  includeEndDate: true,
  interestType: "simple",
};

/** 字段定义：field、可识别的表头别名、是否必填。 */
const FIELD_DEFS = [
  { field: "caseLabel", headers: ["案件标识", "案号", "备注"], required: false },
  { field: "total", headers: ["本金(元)", "本金（元）", "本金"], required: true },
  {
    field: "startDate",
    headers: ["利息起算日期", "起算日期", "起息日"],
    required: true,
  },
  {
    field: "endDate",
    headers: ["利息截止日期", "截止日期", "截止日"],
    required: true,
  },
  { field: "rate", headers: ["LPR倍率", "lpr倍率", "倍率"], required: true },
  { field: "lprY", headers: ["期限类型", "LPR期限", "报价档次"], required: true },
];

const TERM_LABEL_TO_VALUE = {
  一年期: "oneY",
  五年期: "fiveY",
  oneY: "oneY",
  fiveY: "fiveY",
  oney: "oneY",
  fivey: "fiveY",
};

const TERM_VALUE_TO_LABEL = {
  oneY: "一年期",
  fiveY: "五年期",
};

/** 归一化表头文本：去空白与全/半角括号差异。 */
function normalizeHeader(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .trim()
    .replace(/\s+/g, "")
    .replace(/（/g, "(")
    .replace(/）/g, ")");
}

/**
 * 在表头行中定位各字段列下标。
 * @param {Array} headerAoa 表头二维数组行
 * @returns {{colMap:object, missing:Array<string>}}
 */
export function locateBatchColumns(headerAoa) {
  const cells = (headerAoa || []).map(normalizeHeader);
  const colMap = {};
  for (const def of FIELD_DEFS) {
    const aliases = def.headers.map(normalizeHeader);
    const idx = cells.findIndex((cell) => aliases.includes(cell));
    if (idx >= 0) colMap[def.field] = idx;
  }
  const missing = FIELD_DEFS.filter(
    (def) => def.required && !(def.field in colMap)
  ).map((def) => def.headers[0]);
  return { colMap, missing };
}

function cellAt(aoaRow, colMap, field) {
  const idx = colMap[field];
  if (idx === undefined || idx < 0) return undefined;
  const value = aoaRow[idx];
  return typeof value === "string" ? value.trim() : value;
}

/**
 * 把一行二维数组映射为原始字段对象（不做类型转换）。
 * @param {Array} aoaRow 单行单元格
 * @param {object} colMap locateBatchColumns 产出的字段→列下标
 * @param {number} rowNo 表格行号（1 基，含表头，便于定位坏行）
 */
export function mapBatchRow(aoaRow, colMap, rowNo) {
  const label = cellAt(aoaRow, colMap, "caseLabel");
  return {
    rowNo,
    caseLabel:
      label === null || label === undefined || label === ""
        ? ""
        : String(label),
    total: cellAt(aoaRow, colMap, "total"),
    startDate: cellAt(aoaRow, colMap, "startDate"),
    endDate: cellAt(aoaRow, colMap, "endDate"),
    rate: cellAt(aoaRow, colMap, "rate"),
    lprY: cellAt(aoaRow, colMap, "lprY"),
  };
}

/** 判断映射后的行是否整行为空（跳过空行，不计入结果）。 */
export function isEmptyBatchRow(row) {
  return ["total", "startDate", "endDate", "rate", "lprY"].every((key) => {
    const v = row[key];
    return v === null || v === undefined || v === "";
  });
}

/**
 * 解析批量二维表：定位首个标准表头行，映射其后的非空数据行。
 * @param {Array<Array>} aoa SheetJS 读出的二维数组（日期已由 utils 归一化为字符串）
 * @returns {{rows:Array, headerRowIndex?:number, error?:string}}
 */
export function parseBatchAoa(aoa) {
  if (!Array.isArray(aoa) || aoa.length === 0) {
    return { rows: [], error: "文件内容为空，请下载模板按列填写" };
  }
  for (let i = 0; i < aoa.length; i += 1) {
    const { colMap, missing } = locateBatchColumns(aoa[i]);
    if (missing.length === 0) {
      const rows = [];
      for (let j = i + 1; j < aoa.length; j += 1) {
        const mapped = mapBatchRow(aoa[j], colMap, j + 1);
        if (!isEmptyBatchRow(mapped)) rows.push(mapped);
      }
      return { rows, headerRowIndex: i };
    }
  }
  return {
    rows: [],
    error: "未识别到标准表头，请下载模板按列填写后再导入",
  };
}

/**
 * 把多种日期形态归一化为 YYYY-MM-DD；非法返回 null。
 * 仅处理字符串与 Date；Excel 数字序列号由 utils 先转 Date，引擎不解释序列号。
 * @param {*} value
 * @returns {string|null}
 */
export function normalizeDateString(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    const d = dayjs(value);
    return d.isValid() ? d.format("YYYY-MM-DD") : null;
  }
  if (typeof value === "number") return null;
  const normalized = String(value)
    .trim()
    .replace(/[./]/g, "-")
    .replace(/年|月/g, "-")
    .replace(/日/g, "");
  const match = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return null;
  const padded = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(
    2,
    "0"
  )}`;
  const parsed = dayjs(padded);
  if (!parsed.isValid() || parsed.format("YYYY-MM-DD") !== padded) return null;
  return padded;
}

/**
 * 期限类型归一化。
 * @param {*} value
 * @returns {{ok:true, value:"oneY"|"fiveY"} | {ok:false}}
 */
export function normalizeTermType(value) {
  if (value === null || value === undefined || value === "") {
    return { ok: false };
  }
  const key = String(value).trim().replace(/\s+/g, "");
  if (Object.prototype.hasOwnProperty.call(TERM_LABEL_TO_VALUE, key)) {
    return { ok: true, value: TERM_LABEL_TO_VALUE[key] };
  }
  return { ok: false };
}

function isPositiveNumber(value) {
  if (value === null || value === undefined || value === "") return false;
  const num = Number(value);
  return Number.isFinite(num) && num > 0;
}

/**
 * 计算单个批量案件。任何坏数据都转为 ok:false，绝不抛错，保证不阻断整批。
 * @param {object} params
 * @param {object} params.row mapBatchRow 产出的原始行
 * @param {Array} params.lprArr
 * @param {Array} params.benchmarkArr
 */
export function computeBatchItem({ row, lprArr, benchmarkArr }) {
  const base = {
    rowNo: row.rowNo,
    caseLabel: row.caseLabel,
    input: {
      total: row.total,
      startDate: row.startDate,
      endDate: row.endDate,
      rate: row.rate,
      lprY: row.lprY,
    },
  };

  const errors = [];
  if (!isPositiveNumber(row.total)) errors.push("本金须为正数");
  if (!isPositiveNumber(row.rate)) errors.push("LPR倍率须为正数");

  const startDate = normalizeDateString(row.startDate);
  if (!startDate) errors.push("利息起算日期无效");
  const endDate = normalizeDateString(row.endDate);
  if (!endDate) errors.push("利息截止日期无效");

  const term = normalizeTermType(row.lprY);
  if (!term.ok) errors.push("期限类型须为一年期或五年期");

  if (errors.length > 0) {
    return {
      ...base,
      ok: false,
      code: "BATCH_ROW_INVALID",
      message: errors.join("；"),
    };
  }

  const form = {
    total: Number(row.total),
    startDate,
    endDate,
    rate: Number(row.rate),
    lprY: term.value,
    options: { ...DEFAULT_BATCH_OPTIONS },
  };

  const validation = validateFormData(form);
  if (!validation.valid) {
    return { ...base, ok: false, code: validation.code, message: validation.message };
  }

  const result = buildSegments({
    lprArr,
    benchmarkArr,
    total: form.total,
    startDate: form.startDate,
    endDate: form.endDate,
    rate: form.rate,
    lprY: form.lprY,
    options: form.options,
  });

  if (!result.ok) {
    return { ...base, ok: false, code: result.code, message: result.message };
  }

  const summary = summarizeResult(result);
  return {
    ...base,
    ok: true,
    totalDays: summary.totalDays,
    totalInterest: summary.totalInterest,
    segmentCount: summary.segmentCount,
  };
}

/**
 * 同步计算整批（供单测与小批量），等于各分块结果的顺序拼接。
 * @param {Array} rows parseBatchAoa 产出的非空行
 */
export function computeBatch(rows, lprArr, benchmarkArr) {
  return rows.map((row) =>
    computeBatchItem({ row, lprArr, benchmarkArr })
  );
}

/** 期限值转回中文标签，供汇总展示。 */
export function termLabelOf(value) {
  return TERM_VALUE_TO_LABEL[value] || value;
}

/**
 * 构造汇总二维表（首行表头 + 每案一行），交给 utils 写 Excel。
 * @param {Array} results computeBatchItem 结果数组
 * @returns {Array<Array>}
 */
export function buildBatchSummary(results) {
  const body = results.map((r) => {
    const term = normalizeTermType(r.input.lprY);
    const termLabel = term.ok ? termLabelOf(term.value) : r.input.lprY;
    if (r.ok) {
      return [
        r.caseLabel,
        r.input.total,
        r.input.startDate,
        r.input.endDate,
        r.input.rate,
        termLabel,
        r.totalDays,
        Number(round(r.totalInterest, 2)),
        r.segmentCount,
        "成功",
        "",
      ];
    }
    return [
      r.caseLabel,
      r.input.total,
      r.input.startDate,
      r.input.endDate,
      r.input.rate,
      termLabel,
      "",
      "",
      "",
      "失败",
      r.message,
    ];
  });
  return [BATCH_SUMMARY_HEADERS, ...body];
}
