/* eslint-disable */

/**
 * Word(.docx) 浏览器端下载工具：纯前端、数据不出端。
 * 供各举证文书弹窗的「导出 Word」按钮复用，避免下载逻辑分散重复。
 */

const WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * 把 docx Buffer 触发为浏览器下载。
 * @param {Buffer|Uint8Array} buf statementToDocxBuffer 的输出
 * @param {string} filename 带 .docx 后缀的文件名
 */
export function downloadDocxBuffer(buf, filename) {
  const blob = new Blob([buf], { type: WORD_MIME });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 1000);
}

/**
 * 生成带日期的 docx 文件名：${title}_YYYYMMDD.docx
 * @param {string} [title] 文书标题
 * @returns {string}
 */
export function docxFilename(title) {
  const t = title || "举证文书";
  const d = new Date();
  const pad = function (n) {
    return String(n).padStart(2, "0");
  };
  return t + "_" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + ".docx";
}
