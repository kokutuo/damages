/**
 * LPR 报价筛选、分段计息与同利率段合并。
 * 输入/输出均为普通对象与数组，不依赖 Vue，可在 Node 中直接单测。
 */
import { dayjs, diffDays } from "./date.js";

/**
 * 选取计息区间适用的 LPR 报价。
 * - withinRange：起息日（不含）之后、截止日（含）之前发生调整的报价
 * - initialLpr：起息日当天适用的报价，即起息日之前（含当天）最近的一次
 * @param {Array<{date:string, oneY:string, fiveY:string}>} lprArr 按日期倒序
 * @param {string} startDate 起息日 YYYY-MM-DD
 * @param {string} endDate 截止日 YYYY-MM-DD
 */
export function selectApplicableLpr(lprArr, startDate, endDate) {
  const withinRange = lprArr.filter((item) => {
    return (
      dayjs(item.date).isSameOrBefore(dayjs(endDate)) &&
      dayjs(item.date).isAfter(dayjs(startDate))
    );
  });
  const initialLpr = lprArr.find((item) => {
    return dayjs(item.date).isSameOrBefore(dayjs(startDate));
  });
  return { withinRange, initialLpr };
}

/**
 * 合并利率相同的相邻分段：截止日期后移、天数与利息累加。
 * 注意：与历史实现一致，会就地修改数组元素（首元素即入参数组首元素）。
 * @param {Array<{total:*,start:string,end:string,days:number,lpr:string,interest:number}>} arr
 */
export function mergeLPR(arr) {
  if (arr.length === 0) return arr;

  const result = [arr[0]];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i].lpr === result[result.length - 1].lpr) {
      result[result.length - 1].end = arr[i].end;
      result[result.length - 1].days += arr[i].days;
      result[result.length - 1].interest += arr[i].interest;
    } else {
      result.push(arr[i]);
    }
  }
  return result;
}

/**
 * 按 LPR 调整日构建分段计息结果。
 * 计息公式（单利，一年按 365 天）：
 *   利息 = 本金 × 天数 × LPR(%) × 倍率 / 365 / 100
 *
 * @returns {{ok:true, rows:Array, segments:Array} | {ok:false, code:string, message:string}}
 *   rows 为未合并的原始分段，segments 为同利率合并后的展示分段。
 */
export function buildSegments({ lprArr, total, startDate, endDate, rate, lprY }) {
  const { withinRange, initialLpr } = selectApplicableLpr(
    lprArr,
    startDate,
    endDate
  );

  if (!initialLpr) {
    return {
      ok: false,
      code: "NO_INITIAL_LPR",
      message: "起息日早于 LPR 数据的最早记录，无法计算",
    };
  }

  // lprArr 按日期倒序，initialLpr 早于区间内报价，追加在末尾后仍为倒序
  const validLpr = [...withinRange, initialLpr];
  const rows = [];

  for (let i = validLpr.length - 1; i >= 0; i--) {
    const element = validLpr[i];

    let days = 0; // 间隔天数
    let start = ""; // 起算日期
    let end = ""; // 截至日期
    let lpr = ""; // lpr
    let interest = ""; // 利息

    if (validLpr.length === 1) {
      // 整个区间只有一条适用报价，全程按该利率计算（含截止日当天）
      days = diffDays(endDate, startDate) + 1;
      start = startDate;
      end = endDate;
    } else if (i === validLpr.length - 1) {
      days = diffDays(validLpr[i - 1].date, startDate);
      start = startDate;
      end = dayjs(validLpr[i - 1].date).subtract(1, "day").format("YYYY-MM-DD");
    } else if (i === 0) {
      days = diffDays(endDate, element.date) + 1;
      start = element.date;
      end = endDate;
    } else {
      days = diffDays(validLpr[i - 1].date, element.date);
      start = element.date;
      end = dayjs(validLpr[i - 1].date).subtract(1, "day").format("YYYY-MM-DD");
    }

    lpr = element[lprY];

    interest =
      (Number(total) *
        Number(days) *
        Number(lpr) *
        Number(rate)) /
      365 /
      100;

    rows.push({ total, start, end, days, lpr, interest });
  }

  return { ok: true, rows, segments: mergeLPR(rows) };
}
