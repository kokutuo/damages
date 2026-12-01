#!/usr/bin/env node
/**
 * @description 自动拉取 LPR 报价并更新 src/assets/lpr.json
 * 数据源：东方财富 datacenter 公开接口（RPTA_WEB_RATE，页面 https://data.eastmoney.com/cjsj/globalRateLPR.html）
 * 用法：npm run update:lpr（本地手动）或 GitHub Actions 定时调用
 * 退出码：0 成功（含无变化跳过）；1 拉取/校验失败，阻止写入脏数据
 */
const https = require("https");
const fs = require("fs");
const path = require("path");

const TARGET = path.join(__dirname, "..", "src", "assets", "lpr.json");
const LPR_START_DATE = "2019-08-20"; // LPR 改革首报日，更早的历史数据不入库
const API_BASE = "https://datacenter-web.eastmoney.com/api/data/v1/get";
const TOKEN = "894050c76af8597a853f5b408b759f5d"; // 东财前端公开 token，非个人鉴权
const PAGE_SIZE = 500; // 接口单页上限 500 条，已覆盖 2017 年至今

function fetchPage(pageNumber) {
  const params = new URLSearchParams({
    reportName: "RPTA_WEB_RATE",
    columns: "ALL",
    sortColumns: "TRADE_DATE",
    sortTypes: "-1",
    pageNumber: String(pageNumber),
    pageSize: String(PAGE_SIZE),
    token: TOKEN,
    source: "WEB",
    client: "WEB",
  });
  return new Promise((resolve, reject) => {
    const req = https.get(
      `${API_BASE}?${params.toString()}`,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Referer: "https://data.eastmoney.com/cjsj/globalRateLPR.html",
          Accept: "application/json,text/plain,*/*",
        },
        timeout: 30000,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (raw += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(raw));
          } catch (e) {
            reject(new Error(`响应不是合法 JSON: ${e.message}`));
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("请求超时（30s）")));
    req.on("error", reject);
  });
}

// 翻页直到取到 LPR 改革前的数据或没有更多页
async function fetchAll() {
  let all = [];
  for (let page = 1; page <= 10; page++) {
    const json = await fetchPage(page);
    if (!json.success || !json.result || !Array.isArray(json.result.data)) {
      throw new Error(`接口返回异常: ${json.message || "unknown"}`);
    }
    const rows = json.result.data;
    all = all.concat(rows);
    const oldest = rows[rows.length - 1];
    if (!oldest || oldest.TRADE_DATE.slice(0, 10) <= LPR_START_DATE || rows.length < PAGE_SIZE) {
      return all;
    }
  }
  throw new Error("分页超过 10 页上限，疑似接口异常");
}

// 归一化为 lpr.json 的既有结构：[{ date, oneY, fiveY }]，按日期倒序
function normalize(rows) {
  const map = new Map();
  for (const r of rows) {
    const date = String(r.TRADE_DATE || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error(`非法日期: ${r.TRADE_DATE}`);
    }
    if (date < LPR_START_DATE) continue;
    const oneY = Number(r.LPR1Y);
    const fiveY = Number(r.LPR5Y);
    if (!Number.isFinite(oneY) || !Number.isFinite(fiveY)) {
      throw new Error(`${date} 利率字段缺失或非数字: ${JSON.stringify(r)}`);
    }
    // 接口已按日期倒序，防御性去重时保留第一条
    if (!map.has(date)) {
      map.set(date, { date, oneY: oneY.toFixed(2), fiveY: fiveY.toFixed(2) });
    }
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

function diff(oldArr, newArr) {
  const oldMap = new Map(oldArr.map((i) => [i.date, i]));
  const newMap = new Map(newArr.map((i) => [i.date, i]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [date, n] of newMap) {
    const o = oldMap.get(date);
    if (!o) added.push(date);
    else if (o.oneY !== n.oneY || o.fiveY !== n.fiveY) {
      changed.push({ date, from: `${o.oneY}/${o.fiveY}`, to: `${n.oneY}/${n.fiveY}` });
    }
  }
  for (const date of oldMap.keys()) {
    if (!newMap.has(date)) removed.push(date);
  }
  return { added, removed, changed };
}

// 保持与现有 lpr.json 一致的排版：数组两格缩进、每个对象单行
function stringify(arr) {
  const lines = arr.map(
    (i) => `  { "date": "${i.date}", "oneY": "${i.oneY}", "fiveY": "${i.fiveY}" }`
  );
  return `[\n${lines.join(",\n")}\n]\n`;
}

(async () => {
  try {
    console.log("[update-lpr] 开始拉取东方财富 LPR 数据...");
    const rows = await fetchAll();
    const next = normalize(rows);
    if (next.length === 0) throw new Error("归一化后记录为空，终止写入");

    const current = JSON.parse(fs.readFileSync(TARGET, "utf8"));
    const d = diff(current, next);
    if (!d.added.length && !d.removed.length && !d.changed.length) {
      console.log(
        `[update-lpr] 数据无变化，跳过写入（当前 ${current.length} 条，` +
          `${current[current.length - 1].date} ~ ${current[0].date}）`
      );
      return;
    }

    // 先写临时文件再原子替换，避免写入中途失败损坏 lpr.json
    const tmp = TARGET + ".tmp";
    fs.writeFileSync(tmp, stringify(next), "utf8");
    fs.renameSync(tmp, TARGET);

    console.log(`[update-lpr] 已更新 ${TARGET}`);
    console.log(`  新增 ${d.added.length} 条: ${d.added.join(", ") || "-"}`);
    console.log(`  移除 ${d.removed.length} 条: ${d.removed.join(", ") || "-"}`);
    console.log(`  变更 ${d.changed.length} 条:`, d.changed.length ? d.changed : "-");
    console.log(
      `  现共 ${next.length} 条，区间 ${next[next.length - 1].date} ~ ${next[0].date}`
    );
  } catch (e) {
    console.error("[update-lpr] 更新失败:", e.message);
    process.exit(1);
  }
})();
