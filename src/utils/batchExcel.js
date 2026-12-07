/* eslint-disable */

/**
 * 批量计息 Excel 读写（纯前端、数据不出端）。
 * 本模块是 S4 唯一接触 SheetJS 的层：负责文件读取、日期单元格归一化、
 * 空白模板下载与汇总结果导出；领域映射与计算规则全部在 src/engine/batch.js。
 */
import * as XLSX from "xlsx";
import dayjs from "dayjs";
import { BATCH_TEMPLATE_HEADERS } from "../engine";

/** 幂等拼接 .xlsx 后缀，避免 .xlsx.xlsx 双后缀。 */
function withXlsx(name) {
  return /\.xlsx$/i.test(name) ? name : name + ".xlsx";
}

/** 把单元格值归一化：Date → YYYY-MM-DD 字符串，其余原样返回（引擎再做校验）。 */
function normalizeCell(value) {
  if (value instanceof Date) {
    return dayjs(value).isValid() ? dayjs(value).format("YYYY-MM-DD") : value;
  }
  return value;
}

/**
 * 读取批量 Excel/CSV，返回归一化二维数组（日期单元格已转为 YYYY-MM-DD）。
 * @param {File} file
 * @returns {Promise<Array<Array>>}
 */
export function readBatchFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const wb = XLSX.read(e.target.result, { type: "binary", cellDates: true });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
        resolve(aoa.map((row) => (Array.isArray(row) ? row.map(normalizeCell) : row)));
      } catch (err) {
        reject(new Error("Excel 解析失败，请确认文件未损坏且为标准模板"));
      }
    };
    reader.onerror = () => reject(new Error("文件读取失败，请重试"));
    reader.readAsBinaryString(file);
  });
}

/** 模板内置一行示例，帮助律师理解填写格式（导入时可保留或删除）。 */
function templateExampleRow() {
  return ["示例：(2024)京01民初1号", 100000, "2024-01-01", "2024-06-30", 1, "一年期"];
}

/** 下载带表头与示例行的空白批量模板。 */
export function downloadBatchTemplate() {
  const aoa = [BATCH_TEMPLATE_HEADERS, templateExampleRow()];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [
    { wch: 24 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 10 },
    { wch: 10 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "批量计息");
  XLSX.writeFile(wb, withXlsx("批量计息模板"));
}

/**
 * 导出批量汇总结果。
 * @param {Array<Array>} summaryAOA buildBatchSummary 产出的二维表（含表头）
 * @param {string} name 文件名（无需带后缀）
 */
export function downloadBatchSummary(summaryAOA, name) {
  const ws = XLSX.utils.aoa_to_sheet(summaryAOA);
  ws["!cols"] = [
    { wch: 24 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 14 },
    { wch: 8 },
    { wch: 8 },
    { wch: 30 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "批量汇总");
  XLSX.writeFile(wb, withXlsx(name || "批量计息汇总"));
}
