<template>
  <el-dialog
    title="利息计算说明书预览"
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

      <h2 class="doc-section">一、计算要素</h2>
      <table class="doc-table">
        <tbody>
          <tr v-for="(item, i) in statement.parameters" :key="i">
            <td class="param-label">{{ item.label }}</td>
            <td class="param-value">{{ item.value }}</td>
          </tr>
        </tbody>
      </table>

      <h2 class="doc-section">二、分段计算明细</h2>
      <table class="doc-table doc-segments">
        <thead>
          <tr>
            <th>序号</th>
            <th>起算日期</th>
            <th>截止日期</th>
            <th>天数</th>
            <th>利率来源</th>
            <th>公布日期</th>
            <th>{{ isSpread ? "LPR(%)" : "年利率(%)" }}</th>
            <th>{{ isSpread ? "执行利率(%)" : "倍率" }}</th>
            <th>计算算式</th>
            <th>利息(元)</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="seg in statement.segments" :key="seg.index">
            <td>{{ seg.index }}</td>
            <td>{{ seg.start }}</td>
            <td>{{ seg.end }}</td>
            <td>{{ seg.days }}</td>
            <td class="cell-source">{{ seg.rateSourceLabel }}</td>
            <td>{{ seg.rateSourceDate || "—" }}</td>
            <td>{{ seg.rateValue }}</td>
            <td>{{ isSpread ? seg.effectiveRate : `× ${seg.multiplier}` }}</td>
            <td class="cell-formula">{{ seg.formula }}</td>
            <td class="cell-money">{{ seg.interestText }}</td>
          </tr>
          <tr class="row-total">
            <td colspan="3">合计</td>
            <td>{{ statement.totals.totalDays }}</td>
            <td colspan="5"></td>
            <td class="cell-money">{{ statement.totals.totalInterestText }}</td>
          </tr>
        </tbody>
      </table>

      <template v-if="statement.dataVersion">
        <h2 class="doc-section">{{ statement.dataVersion.heading }}</h2>
        <table v-if="statement.dataVersion.type === 'params'" class="doc-table">
          <tbody>
            <tr v-for="(item, i) in statement.dataVersion.items" :key="'dv' + i">
              <td class="param-label">{{ item.label }}</td>
              <td class="param-value">{{ item.value }}</td>
            </tr>
          </tbody>
        </table>
        <div v-else class="doc-text">
          <p v-for="(line, i) in statement.dataVersion.lines" :key="'dvl' + i">{{ line }}</p>
        </div>
      </template>

      <h2 class="doc-section">三、说明与依据</h2>
      <ol class="doc-footnotes">
        <li v-for="(note, i) in statement.footnotes" :key="i">{{ note }}</li>
      </ol>

      <h2 class="doc-section">四、反向核对</h2>
      <div v-if="reconcileReport" class="reconcile">
        <p
          :class="[
            'reconcile-verdict',
            reconcileReport.passed ? 'is-pass' : 'is-fail',
          ]"
        >
          <template v-if="reconcileReport.passed">
            反向核对通过：{{ reconcileReport.summary.passedChecks }}
            项检查全部一致；独立复算
            {{ reconcileReport.summary.segmentCount }} 段，最大偏差
            {{ formatDiff(reconcileReport.summary.maxAbsDiff) }} 元。
          </template>
          <template v-else>
            反向核对发现 {{ reconcileReport.summary.failedChecks }}
            项不一致，请以下表标注项为准复核。
          </template>
        </p>
        <table class="doc-table doc-reconcile">
          <thead>
            <tr>
              <th style="width: 32%">核对项</th>
              <th style="width: 14%">结论</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="c in reconcileReport.checks"
              :key="c.id"
              :class="rowClass(c)"
            >
              <td class="cell-check-label">{{ c.label }}</td>
              <td>{{ statusText(c) }}</td>
              <td class="cell-check-detail">{{ c.details[0] }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="reconcileReport.reconciledAt" class="reconcile-date">
          核对日期：{{ reconcileReport.reconciledAt }}
        </p>
      </div>
      <p v-else class="reconcile-empty">未提供反向核对数据。</p>
    </div>

    <div slot="footer" class="dialog-footer no-print">
      <el-button @click="dialogVisible = false">关闭</el-button>
      <el-button type="success" :disabled="!statement" :loading="exporting" @click="handleExportWord">
        导出 Word
      </el-button>
      <el-button type="primary" :disabled="!statement" @click="handlePrint">
        打印 / 另存 PDF
      </el-button>
    </div>
  </el-dialog>
</template>

<script>
import { adaptStandardStatement, statementToDocxBuffer } from "../engine";
import { downloadDocxBuffer, docxFilename } from "../utils/word";

export default {
  name: "InterestStatementDialog",
  props: {
    visible: {
      type: Boolean,
      required: true,
    },
    statement: {
      type: Object,
      default: null,
    },
    reconcileReport: {
      type: Object,
      default: null,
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
    // 加点 BP 模式下分段表改展示「LPR + 执行利率」两列；倍率模式维持「年利率 + 倍率」
    isSpread() {
      return Boolean(this.statement && this.statement.rateMode === "spread");
    },
  },
  watch: {
    // 打印态 class 守卫：仅在说明书弹窗打开期间，全局 @media print 规则才生效，
    // 避免用户在其他场景下调用浏览器打印时被本组件的全局规则误伤
    visible: {
      immediate: true,
      handler(val) {
        const cls = "statement-printing";
        if (typeof document === "undefined") return;
        document.body.classList.toggle(cls, Boolean(val));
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
        // 标准说明书模型适配为统一 schema，复用同一套 docx 渲染，原渲染/打印不动
        const unified = adaptStandardStatement({
          statement: this.statement,
          reconcileReport: this.reconcileReport,
        });
        const buf = await statementToDocxBuffer(unified);
        downloadDocxBuffer(buf, docxFilename(this.statement.title));
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        this.$message.error("导出 Word 失败：" + msg);
      } finally {
        this.exporting = false;
      }
    },
    statusText(check) {
      if (check.skipped) return "跳过";
      return check.passed ? "通过" : "不一致";
    },
    rowClass(check) {
      if (check.skipped) return "row-skip";
      return check.passed ? "" : "row-fail";
    },
    // 复算最大偏差的人性化展示：小于百万分之一元统一表述，避免科学计数法
    formatDiff(diff) {
      if (Math.abs(diff) < 0.000001) return "小于 0.000001";
      return Number(diff).toFixed(6);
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

.doc-segments {
  font-size: 12px;
  table-layout: auto;
}

.doc-segments td,
.doc-segments th {
  padding: 4px 5px;
  line-height: 1.4;
}

.doc-segments thead th {
  line-height: 1.3;
  white-space: normal;
}

/* 日期/数值列保持单行，避免 “2019-01-01” 被逐字折行；利率来源与算式列自适应 */
.doc-segments td:nth-child(1),
.doc-segments td:nth-child(2),
.doc-segments td:nth-child(3),
.doc-segments td:nth-child(4),
.doc-segments td:nth-child(6),
.doc-segments td:nth-child(7),
.doc-segments td:nth-child(8),
.doc-segments td:nth-child(10) {
  white-space: nowrap;
}

.cell-source {
  text-align: left;
  min-width: 130px;
}

.cell-formula {
  text-align: left;
  white-space: nowrap;
  font-family: Menlo, Consolas, monospace;
  font-size: 11px;
}

.cell-money {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.row-total td {
  font-weight: 700;
  background: #f7f8fa;
}

.doc-footnotes {
  padding-left: 20px;
  margin: 0;
}

.doc-footnotes li {
  margin-bottom: 6px;
  font-size: 13px;
  color: #4e5969;
}

.doc-text p {
  margin: 0 0 6px;
  font-size: 13px;
  color: #4e5969;
}

.reconcile-verdict {
  margin: 8px 0 10px;
  padding: 8px 12px;
  border-radius: 4px;
  font-weight: 700;
}

.reconcile-verdict.is-pass {
  color: #157f3b;
  background: #e8f5ec;
  border: 1px solid #b7e0c4;
}

.reconcile-verdict.is-fail {
  color: #c02a26;
  background: #fdecec;
  border: 1px solid #f3b9b7;
}

.doc-reconcile {
  font-size: 12px;
}

.doc-reconcile td {
  padding: 5px 8px;
}

.cell-check-label {
  text-align: left;
  font-weight: 700;
}

.cell-check-detail {
  text-align: left;
  color: #4e5969;
}

.doc-reconcile .row-fail td {
  background: #fdecec;
  color: #c02a26;
  font-weight: 700;
}

.doc-reconcile .row-skip td {
  color: #86909c;
}

.reconcile-date {
  text-align: right;
  font-size: 12px;
  color: #86909c;
  margin: 8px 0 0;
}

.reconcile-empty {
  color: #86909c;
  font-size: 13px;
}
</style>

<!--
  非 scoped 全局打印样式：scoped 会给选择器追加 [data-v-xxx]，
  既无法隐藏组件外的主页面，也命不中 Element 弹窗外壳（无 scope 属性）。
  用 body.statement-printing 守卫，仅在说明书弹窗打开期间生效。
-->
<style>
@media print {
  @page {
    margin: 15mm;
  }
  /* 打印态隐藏 body 下除弹窗包裹层外的一切节点（含 #app），
     display:none 同时移出渲染流，避免 visibility:hidden 占位撑出空白页 */
  body.statement-printing > *:not(.el-dialog__wrapper) {
    display: none !important;
  }
  body.statement-printing {
    height: auto !important;
    overflow: visible !important;
    background: #fff !important;
  }
  /* 包裹层脱离 fixed 全屏定位，显式给宽后随内容自适应高度，避免收缩成窄条 */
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
  /* 弹窗回归普通文档流，高度随内容增长，跨页由浏览器自然分页 */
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
  body.statement-printing .doc-segments tr {
    break-inside: avoid;
  }
}
</style>
