/**
 * 表单校验：纯函数，不触发任何 UI 副作用。
 * 校验失败时返回 { valid:false, code, message }，由调用方决定如何提示。
 */
import { dayjs } from "./date.js";

/**
 * 校验计息表单要素。
 * @param {{total:*, startDate:string, endDate:string, rate:*}} form
 * @returns {{valid:boolean, code?:string, message?:string}}
 */
export function validateFormData(form) {
  const { total, startDate, endDate, rate } = form;

  if (total === null || total === "" || Number(total) <= 0) {
    return { valid: false, code: "INVALID_PRINCIPAL", message: "请输入正确的本金" };
  }
  if (!startDate || !endDate) {
    return {
      valid: false,
      code: "MISSING_DATE",
      message: "请选择利息起算日期和终止日期",
    };
  }
  if (dayjs(startDate).isAfter(dayjs(endDate))) {
    return {
      valid: false,
      code: "DATE_ORDER_INVALID",
      message: "利息起算日期不能晚于终止日期",
    };
  }
  if (rate === null || rate === "" || Number(rate) <= 0) {
    return {
      valid: false,
      code: "INVALID_RATE",
      message: "请输入正确的 lpr 倍率",
    };
  }
  return { valid: true };
}
