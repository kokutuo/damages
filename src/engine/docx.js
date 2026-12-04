/**
 * 举证文书 → Word(.docx) 渲染。
 * 纯函数模块：输入统一文书模型（document.js 输出的 schema），输出 docx 的 Buffer，
 * 不依赖 Vue / 浏览器 API，可在 Node 直接单测；浏览器层拿到 Buffer 后转 Blob 下载。
 *
 * 统一文书模型 schema：
 *   { title, generatedAt, case: {claimant?, respondent?, caseNo?},
 *     sections: [ {heading?, type, ...} ], footnotes? }
 *   section.type 取值：
 *     - "params"：items [{label, value, strong?}] → 两列表
 *     - "table" ：columns [{key,label,width?,align?}] + rows [{...}] → 多列表（含表头）
 *     - "text"  ：lines [string] → 段落
 */
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  AlignmentType,
  ShadingType,
} from "docx";

const FONT_BODY = "SimSun"; // 宋体（正文）
const FONT_HEAD = "SimHei"; // 黑体（标题）
const SIZE_BODY = 21; // 五号（10.5pt，docx size 单位为半磅）
const SIZE_TITLE = 32; // 16pt
const SIZE_H = 28; // 小四（14pt）
const MARGIN = 1440; // 1 英寸（twips）

/** 构造一段文本运行的统一样式（显式指定东亚字体，确保中文渲染为宋体/黑体）。 */
function runOpts({ bold = false, size = SIZE_BODY, font = FONT_BODY, color } = {}) {
  return {
    bold,
    size,
    font: { name: font, eastAsia: font },
    ...(color ? { color } : {}),
  };
}

/** 段落。 */
function para(text, { bold, size, font, align, color, spacing } = {}) {
  return new Paragraph({
    alignment: align,
    spacing: spacing ?? { after: 80 },
    children: [new TextRun({ text: String(text ?? ""), ...runOpts({ bold, size, font, color }) })],
  });
}

/** 单元格。 */
function cell(text, { bold, align, shading, width } = {}) {
  return new TableCell({
    width: width ? { size: width, type: WidthType.DXA } : undefined,
    shading: shading ? { fill: shading, type: ShadingType.CLEAR, color: "auto" } : undefined,
    margins: { top: 40, bottom: 40, left: 80, right: 80 },
    children: [
      new Paragraph({
        alignment: align,
        children: [new TextRun({ text: String(text ?? ""), ...runOpts({ bold }) })],
      }),
    ],
  });
}

/** 两列要素表（label 加粗居左，value 可加粗）。 */
function buildParamsTable(items) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENT },
    rows: (items || []).map((it) =>
      new TableRow({
        children: [
          cell(it.label, { bold: true, width: 3000 }),
          cell(it.value, { bold: !!it.strong, width: 6360 }),
        ],
      })
    ),
  });
}

const ALIGN_MAP = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
};

/** 多列表（首行表头加粗 + 浅灰底纹）。 */
function buildDataTable(columns, rows) {
  const header = new TableRow({
    tableHeader: true,
    children: (columns || []).map((col) =>
      cell(col.label, {
        bold: true,
        shading: "D9D9D9",
        align: ALIGN_MAP[col.align] || AlignmentType.LEFT,
        width: col.width,
      })
    ),
  });
  const body = (rows || []).map(
    (row) =>
      new TableRow({
        children: (columns || []).map((col) =>
          cell(row[col.key], {
            align: ALIGN_MAP[col.align] || AlignmentType.LEFT,
            width: col.width,
          })
        ),
      })
  );
  return new Table({ width: { size: 100, type: WidthType.PERCENT }, rows: [header, ...body] });
}

/**
 * 把统一文书模型构建为 docx Document（同步，便于单测检查结构）。
 * @param {object} statement
 * @returns {Document}
 */
export function buildStatementDocument(statement) {
  const children = [];

  // 标题
  children.push(
    para(statement.title, {
      bold: true,
      size: SIZE_TITLE,
      font: FONT_HEAD,
      align: AlignmentType.CENTER,
      spacing: { after: 120 },
    })
  );

  // 生成日期
  if (statement.generatedAt) {
    children.push(
      para(`生成日期：${statement.generatedAt}`, {
        align: AlignmentType.RIGHT,
        color: "595959",
        spacing: { after: 160 },
      })
    );
  }

  // 案件首部表（留空字段不渲染）
  const c = statement.case || {};
  const caseFields = [
    ["申请人", c.claimant],
    ["被申请人", c.respondent],
    ["案号", c.caseNo],
  ].filter(([, v]) => v);
  if (caseFields.length) {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENT },
        rows: caseFields.map(
          ([label, value]) =>
            new TableRow({ children: [cell(label, { bold: true, width: 2800 }), cell(value, { width: 6560 })] })
        ),
      })
    );
    children.push(para("", { spacing: { after: 120 } }));
  }

  // 各 section
  for (const sec of statement.sections || []) {
    if (sec.heading) {
      children.push(
        para(sec.heading, {
          bold: true,
          size: SIZE_H,
          font: FONT_HEAD,
          spacing: { before: 200, after: 100 },
        })
      );
    }
    if (sec.type === "params") {
      children.push(buildParamsTable(sec.items));
    } else if (sec.type === "table") {
      children.push(buildDataTable(sec.columns, sec.rows));
    } else if (sec.type === "text") {
      for (const line of sec.lines || []) {
        children.push(para(line, { spacing: { after: 60 } }));
      }
    }
  }

  return new Document({
    styles: { default: { document: { run: { size: SIZE_BODY } } } },
    sections: [
      {
        properties: {
          page: { margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } },
        },
        children,
      },
    ],
  });
}

/**
 * 生成 docx 的 Buffer（Node 与浏览器均可用；浏览器侧 new Blob([buf]) 即可下载）。
 * @param {object} statement
 * @returns {Promise<Buffer>}
 */
export async function statementToDocxBuffer(statement) {
  const doc = buildStatementDocument(statement);
  return Packer.toBuffer(doc);
}
