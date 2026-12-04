<template>
  <el-dialog
    :title="title"
    :visible.sync="dialogVisible"
    fullscreen
    custom-class="statement-dialog"
    :close-on-click-modal="false"
    append-to-body
  >
    <div v-if="statement" class="statement-print">
      <h1 class="doc-title">{{ statement.title }}</h1>

      <div v-if="statement.generatedAt" class="doc-meta">
        生成日期：{{ statement.generatedAt }}
      </div>

      <table v-if="hasCase" class="doc-case">
        <tbody>
          <tr v-if="statement.case.claimant">
            <td class="case-label">申请人（原告）</td>
            <td class="case-value">{{ statement.case.claimant }}</td>
          </tr>
          <tr v-if="statement.case.respondent">
            <td class="case-label">被申请人（被告）</td>
            <td class="case-value">{{ statement.case.respondent }}</td>
          </tr>
          <tr v-if="statement.case.caseNo">
            <td class="case-label">案号</td>
            <td class="case-value">{{ statement.case.caseNo }}</td>
          </tr>
        </tbody>
      </table>

      <div v-for="(sec, si) in statement.sections" :key="si" class="sec-block">
        <h2 v-if="sec.heading" class="doc-section">{{ sec.heading }}</h2>

        <table v-if="sec.type === 'params'" class="doc-table">
          <tbody>
            <tr v-for="(it, ii) in sec.items" :key="ii">
              <td class="param-label">{{ it.label }}</td>
              <td class="param-value" :class="{ 'is-strong': it.strong }">
                {{ it.value }}
              </td>
            </tr>
          </tbody>
        </table>

        <table v-else-if="sec.type === 'table'" class="doc-table gen-table">
          <thead>
            <tr>
              <th
                v-for="(col, ci) in sec.columns"
                :key="ci"
                :style="{ textAlign: col.align || 'center' }"
              >
                {{ col.label }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, ri) in sec.rows" :key="ri">
              <td
                v-for="(col, ci) in sec.columns"
                :key="ci"
                :style="{ textAlign: col.align || 'left' }"
              >
                {{ row[col.key] }}
              </td>
            </tr>
          </tbody>
        </table>

        <div v-else-if="sec.type === 'text'" class="doc-text">
          <p v-for="(line, li) in sec.lines" :key="li">{{ line }}</p>
        </div>
      </div>
    </div>

    <div slot="footer" class="dialog-footer no-print">
      <el-button @click="dialogVisible = false">关闭</el-button>
      <el-button
        type="success"
        :disabled="!statement"
        :loading="exporting"
        @click="handleExportWord"
      >
        导出 Word
      </el-button>
      <el-button type="primary" :disabled="!statement" @click="handlePrint">
        打印 / 另存 PDF
      </el-button>
    </div>
  </el-dialog>
</template>

<script>
import { statementToDocxBuffer } from "../engine";
import { downloadDocxBuffer, docxFilename } from "../utils/word";

export default {
  name: "StatementDialog",
  props: {
    visible: {
      type: Boolean,
      required: true,
    },
    statement: {
      type: Object,
      default: null,
    },
    title: {
      type: String,
      default: "举证文书预览",
    },
  },
  data() {
    return { exporting: false };
  },
  computed: {
    dialogVisible: {
      get() {
        return this.visible;
      },
      set(val) {
        this.$emit("update:visible", val);
      },
    },
    hasCase() {
      const c = (this.statement && this.statement.case) || {};
      return Boolean(c.claimant || c.respondent || c.caseNo);
    },
    fileName() {
      return docxFilename(this.statement && this.statement.title);
    },
  },
  watch: {
    // 打印态 class 守卫：仅在本弹窗打开期间，全局 @media print 规则才生效，
    // 避免用户在其他场景下调用浏览器打印时被全局规则误伤
    visible: {
      immediate: true,
      handler(val) {
        if (typeof document === "undefined") return;
        document.body.classList.toggle("statement-printing", Boolean(val));
      },
    },
  },
  beforeDestroy() {
    if (typeof document !== "undefined") {
      document.body.classList.remove("statement-printing");
    }
  },
  methods: {
    handlePrint() {
      window.print();
    },
    async handleExportWord() {
      if (!this.statement) return;
      this.exporting = true;
      try {
        const buf = await statementToDocxBuffer(this.statement);
        downloadDocxBuffer(buf, this.fileName);
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        this.$message.error("导出 Word 失败：" + msg);
      } finally {
        this.exporting = false;
      }
    },
  },
};
</script>

<style scoped>
.statement-print {
  max-width: 900px;
  margin: 0 auto;
  padding: 24px 28px;
  background: #fff;
  color: #1f2329;
  font-family: "Songti SC", "SimSun", "Noto Serif CJK SC", serif;
  font-size: 14px;
  line-height: 1.7;
}

.doc-title {
  margin: 0 0 12px;
  text-align: center;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: 4px;
}

.doc-meta {
  text-align: right;
  font-size: 13px;
  color: #4e5969;
  margin-bottom: 16px;
}

.doc-section {
  font-size: 16px;
  font-weight: 700;
  margin: 22px 0 10px;
}

.doc-table {
  width: 100%;
  border-collapse: collapse;
}

.doc-table th,
.doc-table td {
  border: 1px solid #5a6068;
  padding: 6px 8px;
  text-align: center;
  vertical-align: middle;
}

.doc-table thead th {
  background: #f2f3f5;
  font-weight: 700;
}

.param-label,
.case-label {
  width: 180px;
  background: #f7f8fa;
  font-weight: 700;
  text-align: center;
}

.param-value {
  text-align: left;
}

.param-value.is-strong {
  font-weight: 700;
}

.doc-case {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 8px;
}

.doc-case td {
  border: 1px solid #5a6068;
  padding: 6px 10px;
}

.case-value {
  text-align: left;
}

.gen-table {
  font-size: 12px;
  table-layout: auto;
}

.gen-table td,
.gen-table th {
  padding: 5px 6px;
  line-height: 1.4;
}

.doc-text {
  margin: 6px 0;
}

.doc-text p {
  margin: 0 0 6px;
  font-size: 13px;
  color: #4e5969;
  white-space: pre-wrap;
}
</style>

<!--
  非 scoped 全局打印样式：scoped 会给选择器追加 [data-v-xxx]，
  既无法隐藏组件外的主页面，也命不中 Element 弹窗外壳（无 scope 属性）。
  用 body.statement-printing 守卫，仅在文书弹窗打开期间生效。
-->
<style>
@media print {
  @page {
    margin: 15mm;
  }
  body.statement-printing > *:not(.el-dialog__wrapper) {
    display: none !important;
  }
  body.statement-printing {
    height: auto !important;
    overflow: visible !important;
    background: #fff !important;
  }
  body.statement-printing .el-dialog__wrapper {
    position: absolute !important;
    top: 0 !important;
    left: 0 !important;
    right: auto !important;
    bottom: auto !important;
    width: 100% !important;
    height: auto !important;
    overflow: visible !important;
  }
  body.statement-printing .statement-dialog {
    position: static !important;
    width: 100% !important;
    max-width: none !important;
    height: auto !important;
    margin: 0 !important;
    box-shadow: none !important;
    overflow: visible !important;
  }
  body.statement-printing .statement-dialog .el-dialog__header,
  body.statement-printing .statement-dialog .el-dialog__footer,
  body.statement-printing .no-print {
    display: none !important;
  }
  body.statement-printing .statement-dialog .el-dialog__body {
    max-height: none !important;
    height: auto !important;
    padding: 0 !important;
    overflow: visible !important;
  }
  body.statement-printing .statement-print {
    max-width: none;
    padding: 0;
  }
  body.statement-printing .gen-table tr {
    break-inside: avoid;
  }
}
</style>
