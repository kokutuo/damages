<template>
  <div id="app">
    <div class="left">
      <el-form :model="formData" label-width="100px">
        <el-form-item label="本金">
          <el-input v-model="formData.total" type="number"></el-input>
        </el-form-item>
        <el-form-item label="利息起算日期">
          <el-date-picker
            type="date"
            placeholder="选择日期"
            style="width: 100%"
            v-model="formData.startDate"
            value-format="yyyy-MM-dd"
          ></el-date-picker>
        </el-form-item>
        <el-form-item label="利息终止日期">
          <el-date-picker
            type="date"
            placeholder="选择日期"
            style="width: 100%"
            v-model="formData.endDate"
            value-format="yyyy-MM-dd"
          ></el-date-picker>
        </el-form-item>
        <el-form-item label="利率方式">
          <el-radio-group v-model="formData.options.rateMode">
            <el-radio label="multiplier">LPR 倍率</el-radio>
            <el-radio label="spread">加点 BP</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item
          v-if="formData.options.rateMode === 'spread'"
          key="spread-bp"
          label="加点 BP"
        >
          <el-input
            v-model.number="formData.options.spreadBp"
            type="number"
            placeholder="可正可负，如 50 或 -30"
          ></el-input>
          <div style="color: #909399; font-size: 12px; line-height: 1.4">
            1 BP = 0.01%，执行利率 = 当期 LPR + BP/100，随 LPR 调息浮动
          </div>
        </el-form-item>
        <el-form-item v-else key="multiplier-rate" label="LPR倍率">
          <el-input v-model="formData.rate" type="number"></el-input>
        </el-form-item>
        <el-form-item label="lpr">
          <el-select v-model="formData.lprY" placeholder="请选择活动区域">
            <el-option label="一年期" value="oneY"></el-option>
            <el-option label="五年期" value="fiveY"></el-option>
          </el-select>
        </el-form-item>
        <el-divider content-position="left">计息口径（默认与标准计算一致）</el-divider>
        <el-form-item label="天数惯例">
          <el-select v-model="formData.options.convention" style="width: 100%">
            <el-option label="ACT/365（实际天数/365，默认）" value="ACT/365"></el-option>
            <el-option label="ACT/360（实际天数/360）" value="ACT/360"></el-option>
            <el-option label="30/360（每月30天/每年360天）" value="30/360"></el-option>
          </el-select>
        </el-form-item>
        <el-form-item label="含截止日">
          <el-switch v-model="formData.options.includeEndDate"></el-switch>
        </el-form-item>
        <el-form-item label="计息方式">
          <el-radio-group v-model="formData.options.interestType">
            <el-radio label="simple">单利</el-radio>
            <el-radio label="compound">复利（逐段结转）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-divider content-position="left">专项计算入口</el-divider>
        <el-form-item>
          <el-button @click="statutoryVisible = true">法定专项计息</el-button>
          <el-button @click="repaymentVisible = true">还款冲抵计算</el-button>
          <el-button @click="manualRepaymentVisible = true">手动还款分段</el-button>
          <el-button @click="penaltyCompoundVisible = true">罚息复利组合</el-button>
        </el-form-item>
        <el-divider content-position="left">本地案件库（数据不出端）</el-divider>
        <el-form-item>
          <el-button @click="openSaveLibrary">存入案件库</el-button>
          <el-button @click="openCaseLibrary">案件库</el-button>
        </el-form-item>
        <el-divider content-position="left">批量作业（数据不出端）</el-divider>
        <el-form-item>
          <el-button @click="batchVisible = true">批量计息（Excel）</el-button>
        </el-form-item>
        <el-divider content-position="left">文书信息（选填，仅用于计算说明书）</el-divider>
        <el-form-item label="申请人/原告">
          <el-input v-model="caseMeta.claimant" placeholder="留空则说明书不显示"></el-input>
        </el-form-item>
        <el-form-item label="被申请人/被告">
          <el-input v-model="caseMeta.respondent" placeholder="留空则说明书不显示"></el-input>
        </el-form-item>
        <el-form-item label="案号">
          <el-input v-model="caseMeta.caseNo" placeholder="如（2024）京0105民初XXXX号"></el-input>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="onSubmit">计算</el-button>
          <el-button type="primary" @click="exportExcel">导出</el-button>
          <el-button @click="openStatement">计算说明书</el-button>
        </el-form-item>
      </el-form>
    </div>
    <div class="right">
      <el-table
        :summary-method="getSummaries"
        :data="tableData"
        stripe
        show-summary
        style="width: 100%"
      >
        <el-table-column prop="total" label="本金"> </el-table-column>
        <el-table-column prop="start" label="利息起算日期" min-width="120"> </el-table-column>
        <el-table-column prop="end" label="利息截止日期" min-width="120"> </el-table-column>
        <el-table-column prop="days" label="计算天数"> </el-table-column>
        <el-table-column
          prop="lpr"
          :label="formData.options.rateMode === 'spread' ? '执行利率（%）' : 'LPR（%）'"
          min-width="100"
          :formatter="rateFt"
        > </el-table-column>
        <el-table-column prop="interest" label="利息" :formatter="intFt">
        </el-table-column>
      </el-table>
    </div>
    <interest-statement-dialog
      :visible.sync="statementVisible"
      :statement="statement"
      :reconcile-report="reconcileReport"
    ></interest-statement-dialog>
    <statutory-calc-dialog
      :visible.sync="statutoryVisible"
      :lpr-arr="lprArr"
      :meta="statementMeta"
      @open-statement="openStatutoryStatement"
    ></statutory-calc-dialog>
    <repayment-dialog
      :visible.sync="repaymentVisible"
      :timeline="mergedTimeline"
      :meta="statementMeta"
      @open-statement="openRepaymentStatement"
    ></repayment-dialog>
    <repayment-manual-dialog
      :visible.sync="manualRepaymentVisible"
      :timeline="mergedTimeline"
    ></repayment-manual-dialog>
    <penalty-compound-dialog
      :visible.sync="penaltyCompoundVisible"
      :timeline="mergedTimeline"
      :meta="statementMeta"
      @open-statement="openPenaltyStatement"
    ></penalty-compound-dialog>
    <statement-dialog
      :visible.sync="specialStatementVisible"
      :statement="specialStatement"
    ></statement-dialog>
    <case-library-dialog
      :visible.sync="caseLibraryVisible"
      :pending="savePayload"
      @save-completed="onSaveCompleted"
      @cancel-save="onCancelSave"
      @load-scheme="onLoadScheme"
    ></case-library-dialog>
    <batch-calc-dialog
      :visible.sync="batchVisible"
      :lpr-arr="lprArr"
      :benchmark-arr="benchmarkArr"
    ></batch-calc-dialog>
  </div>
</template>

<script>
/* eslint-disable */
import Excel from "./utils/excel";
import Dayjs from "dayjs";
import { calculateInterest, validateFormData, round, buildInterestStatement, reconcileInterest, mergeRateTimeline, buildRateDataVersion, diffAgainstSnapshot } from "./engine";
import InterestStatementDialog from "./components/InterestStatementDialog.vue";
import StatutoryCalcDialog from "./components/StatutoryCalcDialog.vue";
import RepaymentDialog from "./components/RepaymentDialog.vue";
import RepaymentManualDialog from "./components/RepaymentManualDialog.vue";
import PenaltyCompoundDialog from "./components/PenaltyCompoundDialog.vue";
import StatementDialog from "./components/StatementDialog.vue";
import CaseLibraryDialog from "./components/CaseLibraryDialog.vue";
import BatchCalcDialog from "./components/BatchCalcDialog.vue";

export default {
  name: "App",
  components: { InterestStatementDialog, StatutoryCalcDialog, RepaymentDialog, RepaymentManualDialog, PenaltyCompoundDialog, StatementDialog, CaseLibraryDialog, BatchCalcDialog },
  data: function () {
    return {
      visible: false,
      formData: {
        total: null,
        startDate: "",
        endDate: "",
        rate: 1,
        lprY: "oneY",
        lprArr: [],
        // 计息口径：默认值与历史标准计息完全等价（ACT/365 + 含截止日 + 单利 + 倍率）
        options: {
          convention: "ACT/365",
          includeEndDate: true,
          interestType: "simple",
          rateMode: "multiplier",
          spreadBp: 0,
        },
      },
      // 计算说明书选填的案件首部信息
      caseMeta: {
        claimant: "",
        respondent: "",
        caseNo: "",
      },
      tableData: [],
      // 保留最近一次成功计息的完整结果（含 trace），供生成说明书使用
      lastResult: null,
      statementVisible: false,
      statement: null,
      // 反向核对报告（独立路径复算的自检结果），随说明书一并展示
      reconcileReport: null,
      // 法定专项计息 / 还款冲抵两个独立弹窗
      statutoryVisible: false,
      repaymentVisible: false,
      // 手动还款分段（四分量录入）独立弹窗
      manualRepaymentVisible: false,
      // 罚息 / 复利 / 正常利息组合计算独立弹窗
      penaltyCompoundVisible: false,
      // 通用举证文书预览弹窗（专项 / 还款冲抵共用），含打印与导出 Word
      specialStatement: null,
      specialStatementVisible: false,
      // 打开文书预览时暂存来源弹窗，预览关闭后恢复（保证打印时仅一个弹窗壳）
      statementReturnTo: null,
      // 本地案件库弹窗：savePayload 非空时为「存入」模式，null 为纯浏览模式
      caseLibraryVisible: false,
      savePayload: null,
      // 批量计息弹窗（Excel 导入 + 主线程分块计算）
      batchVisible: false,
      // 载入历史方案后暂存快照，下一次重算完成时据此提示与快照的差异
      loadedScheme: null,
      // 在 data 根层声明，使 mounted 中的 JSON 赋值具备响应式（computed/弹窗 props 依赖）
      lprArr: [],
      benchmarkArr: [],
    };
  },
  computed: {
    // 合并 LPR 与央行基准的倒序时间线（含 source），供还款冲抵弹窗适配升序利率表
    mergedTimeline() {
      if (!this.lprArr || this.lprArr.length === 0) return [];
      return mergeRateTimeline(this.lprArr, this.benchmarkArr || []);
    },
    // 统一注入各举证文书的案件首部信息、生成日期与利率数据版本
    statementMeta() {
      return {
        claimant: this.caseMeta.claimant,
        respondent: this.caseMeta.respondent,
        caseNo: this.caseMeta.caseNo,
        generatedAt: Dayjs().format("YYYY-MM-DD"),
        dataVersion: buildRateDataVersion({
          lprArr: this.lprArr,
          benchmarkArr: this.benchmarkArr,
        }),
      };
    },
  },
  watch: {
    // 文书预览关闭后，恢复打开它的来源弹窗（数据仍在，组件未销毁）
    specialStatementVisible(val) {
      if (val || !this.statementReturnTo) return;
      const to = this.statementReturnTo;
      this.statementReturnTo = null;
      if (to === "statutory") this.statutoryVisible = true;
      else if (to === "repayment") this.repaymentVisible = true;
      else if (to === "penalty") this.penaltyCompoundVisible = true;
    },
  },
  mounted() {
    // dayjs 插件已在 engine/date.js 中统一初始化
    this.lprArr = require("./assets/lpr.json");
    // 2019-08 LPR 改革前的央行贷款基准利率，用于跨改革期分段自动衔接
    this.benchmarkArr = require("./assets/benchmark.json");
  },
  methods: {
    onSubmit() {
      const validation = validateFormData(this.formData);
      if (!validation.valid) {
        this.$message.warning({
          message: validation.message,
          duration: 1500,
        });
        return;
      }

      const result = calculateInterest({
        lprArr: this.lprArr,
        benchmarkArr: this.benchmarkArr,
        form: this.formData,
      });

      if (!result.ok) {
        this.$message.error({
          message: result.message,
          duration: 2000,
        });
        this.tableData = [];
        this.lastResult = null;
        this.reconcileReport = null;
        return;
      }

      this.tableData = result.segments;
      this.lastResult = result;

      // 若由历史快照载入后重算，提示重算结果与快照的差异，避免误举证
      if (this.loadedScheme) {
        const diff = diffAgainstSnapshot(this.loadedScheme, result);
        const snapshotName = this.loadedScheme.name;
        this.loadedScheme = null;
        if (diff.totalInterestDiff === 0 && diff.totalDaysDiff === 0) {
          this.$message.success({
            message: `重算结果与历史快照「${snapshotName}」完全一致`,
            duration: 2500,
          });
        } else {
          this.$message.warning({
            message: `与历史快照「${snapshotName}」存在差异：利息 ${diff.totalInterestDiffText} 元、天数 ${diff.totalDaysDiff} 天`,
            duration: 4000,
          });
        }
      }
    },

    openStatement() {
      if (!this.lastResult) {
        this.$message.warning({
          message: "请先进行计算",
          duration: 1500,
        });
        return;
      }

      const built = buildInterestStatement({
        result: this.lastResult,
        form: this.formData,
        // 统一走 statementMeta，确保案件首部、生成日期与利率数据版本注入口径一致
        meta: this.statementMeta,
      });

      if (!built.ok) {
        this.$message.error({
          message: built.message,
          duration: 2000,
        });
        return;
      }

      this.statement = built.statement;

      // 反向核对：以原始利率数据与文书模型走独立复算路径，结果随说明书展示
      const reconciled = reconcileInterest({
        result: this.lastResult,
        statement: built.statement,
        lprArr: this.lprArr,
        benchmarkArr: this.benchmarkArr,
        meta: { reconciledAt: Dayjs().format("YYYY-MM-DD") },
      });
      this.reconcileReport = reconciled.ok ? reconciled : null;

      this.statementVisible = true;
    },

    // 法定专项 / 还款冲抵文书预览：关闭来源弹窗，打开通用预览；
    // 预览关闭后由 watch 恢复来源弹窗（组件未销毁，计算结果保留）
    openStatutoryStatement(statement) {
      this.specialStatement = statement;
      this.statementReturnTo = "statutory";
      this.statutoryVisible = false;
      this.specialStatementVisible = true;
    },
    openRepaymentStatement(statement) {
      this.specialStatement = statement;
      this.statementReturnTo = "repayment";
      this.repaymentVisible = false;
      this.specialStatementVisible = true;
    },
    openPenaltyStatement(statement) {
      this.specialStatement = statement;
      this.statementReturnTo = "penalty";
      this.penaltyCompoundVisible = false;
      this.specialStatementVisible = true;
    },

    // 把当前计息结果存入本地案件库（显式手动保存，数据仅落浏览器 IndexedDB）
    openSaveLibrary() {
      if (!this.lastResult) {
        this.$message.warning({
          message: "请先进行计算",
          duration: 1500,
        });
        return;
      }
      this.savePayload = {
        form: this.formData,
        result: this.lastResult,
        dataVersion: this.statementMeta.dataVersion,
        caseMeta: { ...this.caseMeta },
      };
      this.caseLibraryVisible = true;
    },
    // 纯浏览模式打开案件库
    openCaseLibrary() {
      this.savePayload = null;
      this.caseLibraryVisible = true;
    },
    onSaveCompleted() {
      this.savePayload = null;
    },
    onCancelSave() {
      this.savePayload = null;
    },
    // 载入历史方案：还原表单与分段快照；完整 trace 不入库，出具说明书前需重算
    onLoadScheme(scheme) {
      this.formData = { ...this.formData, ...JSON.parse(JSON.stringify(scheme.form)) };
      // 旧快照无利率方式字段，归一化为倍率默认值。
      // 仅以快照自身 options 为准，避免合并到当前会话残留的加点设置，保证历史案件严格等价回显。
      const snapshotOptions = (scheme.form && scheme.form.options) || {};
      this.formData.options = {
        ...this.formData.options,
        ...snapshotOptions,
        rateMode: snapshotOptions.rateMode || "multiplier",
        spreadBp: snapshotOptions.rateMode === "spread" ? snapshotOptions.spreadBp || 0 : 0,
      };
      this.tableData = JSON.parse(JSON.stringify(scheme.segments));
      this.lastResult = null;
      this.reconcileReport = null;
      this.loadedScheme = scheme;
      const latest =
        scheme.dataVersion && scheme.dataVersion.lpr ? scheme.dataVersion.lpr.latestDate : "—";
      this.$message.info({
        message: `已载入历史快照「${scheme.name}」（LPR 数据截止 ${latest}），请点「计算」用最新数据重算后再出具说明书`,
        duration: 4000,
      });
    },

    exportExcel() {
      let data = [...this.tableData];
      console.log("🚀 ~ exportExcel ~ data:", data);

      if (data.length === 0) {
        this.$message.warning({
          message: "请先进行计算",
          duration: 1500,
        });
        return;
      }

      let totalInt = this.round(
        data.reduce((prev, curr) => {
          return +prev + +curr.interest;
        }, 0)
      );

      let totalDay = data.reduce((prev, curr) => {
        return +prev + +curr.days;
      }, 0);

      data.push({
        total: "合计",
        start: this.formData.startDate,
        end: this.formData.endDate,
        days: totalDay,
        lpr: "/",
        interest: +totalInt,
      });

      console.log("🚀 ~ file: App.vue:195 ~ exportExcel ~ data:", data);

      let header = [
        "本金",
        "利息起算日期",
        "利息截止日期",
        "计算天数",
        "LPR（%）",
        "利息",
      ];
      Excel.exportExcel(
        data,
        "违约金计算表格" + Dayjs().format() + ".xlsx",
        header
      );
    },

    getSummaries(param) {
      const { columns, data } = param;
      const sums = [];
      columns.forEach((column, index) => {
        if (index === 0) {
          sums[index] = "合计";
          return;
        }
        if (index === 1) {
          sums[index] = this.formData.startDate;
          return;
        }
        if (index === 2) {
          sums[index] = this.formData.endDate;
          return;
        }
        if (index === 4) {
          sums[index] = "/";
          return;
        }
        const values = data.map((item) => Number(item[column.property]));
        if (!values.every((value) => isNaN(value))) {
          sums[index] = this.round(
            values.reduce((prev, curr) => {
              const value = Number(curr);
              if (!isNaN(value)) {
                return prev + curr;
              } else {
                return prev;
              }
            }, 0)
          );
        } else {
          sums[index] = "N/A";
        }
      });

      return sums;
    },

    // 舍入逻辑已抽离至 engine/number.js，此处保留方法以兼容模板与汇总调用
    round(x, pre = 2) {
      return round(x, pre);
    },
    intFt(row) {
      return this.round(row.interest, 3);
    },
    // 利率列：倍率模式维持原始 LPR 报价展示；加点模式展示执行利率（LPR±BP 后）
    rateFt(row) {
      if (this.formData.options.rateMode === "spread") {
        return this.round(row.effectiveRate, 4);
      }
      return row.lpr;
    },
  },
};
</script>

<style>
body {
  margin: 0;
  padding: 10px;
  box-sizing: border-box;
  background: #eeeeee9d;
}

#app {
  font-family: Avenir, Helvetica, Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-align: center;
  color: #2c3e50;
  display: flex;
  flex-direction: column;
}

.left,
.right {
  box-sizing: border-box;
  background: #ffffff;
  border-radius: 10px;
  padding: 10px;
  margin-bottom: 20px;
  overflow: auto;
}

.left {
  width: 100%;
}

.right {
  width: 100%;
  box-shadow: 0 2px 12px 0 rgba(0, 0, 0, 0.1);
}

/* 媒体查询 - PC端 */
@media (min-width: 992px) {
  #app {
    flex-direction: row;
  }
  
  .left {
    width: 600px;
    margin-right: 20px;
    height: calc(100vh - 20px);
  }
  
  .right {
    flex-grow: 1;
    height: calc(100vh - 20px);
  }
}

/* 媒体查询 - 平板 */
@media (min-width: 768px) and (max-width: 991px) {
  .el-form-item {
    margin-bottom: 15px;
  }
  
  .el-table {
    font-size: 14px;
  }
}

/* 媒体查询 - 手机端 */
@media (max-width: 767px) {
  .el-form-item {
    margin-bottom: 10px;
  }
  
  .el-table {
    font-size: 12px;
    overflow-x: auto;
    display: block;
  }
  
  .el-table__body-wrapper {
    overflow-x: auto;
  }
  
  .el-button {
    padding: 8px 12px;
    font-size: 12px;
  }
}
</style>
