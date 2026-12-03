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
            <th>年利率(%)</th>
            <th>倍率</th>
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
            <td>× {{ seg.multiplier }}</td>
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

      <h2 class="doc-section">三、说明与依据</h2>
      <ol class="doc-footnotes">
        <li v-for="(note, i) in statement.footnotes" :key="i">{{ note }}</li>
      </ol>
    </div>

    <div slot="footer" class="dialog-footer no-print">
      <el-button @click="dialogVisible = false">关闭</el-button>
      <el-button type="primary" :disabled="!statement" @click="handlePrint">
        打印 / 另存 PDF
      </el-button>
    </div>
  </el-dialog>
</template>

<script>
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
