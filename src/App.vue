<template>
  <div id="app">
    <div class="app-shell">
      <!-- 顶部品牌区 -->
      <header class="app-header">
        <div class="brand">
          <img class="brand-logo" :src="logoUrl" alt="logo" />
          <div class="brand-text">
            <h1 class="brand-title">LPR 利息计算与举证工具</h1>
            <p class="brand-sub">面向律师与法务的逾期利息 / 违约金分段计算、举证文书与反向核对平台</p>
          </div>
        </div>
        <ul class="trust-tags">
          <li><i class="el-icon-lock"></i>数据不出端</li>
          <li><i class="el-icon-data-line"></i>内置权威利率</li>
          <li><i class="el-icon-document-checked"></i>可举证可复核</li>
        </ul>
      </header>

      <!-- 项目介绍与使用说明（可折叠） -->
      <el-collapse v-model="introActive" class="intro-collapse">
        <el-collapse-item name="intro">
          <template #title>
            <div class="intro-title">
              <i class="el-icon-s-operation"></i>
              <span>项目介绍与使用说明</span>
              <span class="intro-hint">功能导览 · 分步指引 · 数据口径</span>
            </div>
          </template>
          <div class="intro-body">
            <div class="intro-grid">
              <div class="intro-col">
                <h3 class="intro-col-title">功能导览</h3>
                <ul class="feature-list">
                  <li><i class="el-icon-c-scale-to-original"></i><div><b>LPR 分段计息</b><span>按利率调整自动分段，支持倍率 / 加点 BP、多种天数惯例与单复利</span></div></li>
                  <li><i class="el-icon-s-flag"></i><div><b>法定专项计息</b><span>加倍迟延履行利息、民间借贷四倍上限、买卖合同逾期加计</span></div></li>
                  <li><i class="el-icon-coin"></i><div><b>还款冲抵计算</b><span>多次还款按费用→利息→本金顺序自动冲抵，另支持手动分段</span></div></li>
                  <li><i class="el-icon-data-analysis"></i><div><b>罚息复利组合</b><span>正常利息、逾期罚息、按月复利三费分列，输出切片与滚动周期</span></div></li>
                  <li><i class="el-icon-document"></i><div><b>举证说明书</b><span>导出 Word 文书，附逐段算式、反向核对与利率数据版本指纹</span></div></li>
                  <li><i class="el-icon-folder-opened"></i><div><b>案件库与批量作业</b><span>本地 IndexedDB 归档多方案，Excel 模板批量计息并汇总</span></div></li>
                </ul>
              </div>
              <div class="intro-col">
                <h3 class="intro-col-title">四步上手</h3>
                <ol class="step-list">
                  <li><span class="step-no">1</span><div><b>录入参数</b><span>在左侧填写本金、起止日期、利率方式与计息口径</span></div></li>
                  <li><span class="step-no">2</span><div><b>分段计算</b><span>点击「计算」，右侧展示分段明细与合计</span></div></li>
                  <li><span class="step-no">3</span><div><b>补充案件信息</b><span>选填申请人 / 被告 / 案号，用于文书首部</span></div></li>
                  <li><span class="step-no">4</span><div><b>导出与举证</b><span>导出 Excel 或生成含反向核对的 Word 说明书</span></div></li>
                </ol>
                <p class="intro-note">全部计算在浏览器本地完成，不上传任何案件数据；LPR 与央行基准利率内置在应用内，改革前区间自动衔接基准利率。</p>
              </div>
            </div>
          </div>
        </el-collapse-item>
      </el-collapse>

      <!-- 主工作区 -->
      <el-row :gutter="20" class="workspace">
        <el-col :xs="24" :sm="24" :md="10" :lg="9" :xl="9" class="workspace-col">
          <el-card shadow="never" class="panel form-card">
            <div slot="header" class="panel-header">
              <i class="el-icon-edit-outline"></i>
              <span>计息参数</span>
            </div>
            <el-form :model="formData" label-width="104px" class="calc-form">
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
                <div class="field-hint">
                  1 BP = 0.01%，执行利率 = 当期 LPR + BP/100，随 LPR 调息浮动
                </div>
              </el-form-item>
              <el-form-item v-else key="multiplier-rate" label="LPR倍率">
                <el-input v-model="formData.rate" type="number"></el-input>
              </el-form-item>
              <el-form-item label="LPR 档次">
                <el-select v-model="formData.lprY" style="width: 100%">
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
              <div class="entry-grid">
                <el-button class="entry-btn" @click="statutoryVisible = true">
                  <i class="el-icon-s-flag"></i>法定专项计息
                </el-button>
                <el-button class="entry-btn" @click="repaymentVisible = true">
                  <i class="el-icon-coin"></i>还款冲抵计算
                </el-button>
                <el-button class="entry-btn" @click="manualRepaymentVisible = true">
                  <i class="el-icon-edit-outline"></i>手动还款分段
                </el-button>
                <el-button class="entry-btn" @click="penaltyCompoundVisible = true">
                  <i class="el-icon-data-analysis"></i>罚息复利组合
                </el-button>
              </div>

              <el-divider content-position="left">本地案件库（数据不出端）</el-divider>
              <div class="entry-grid">
                <el-button class="entry-btn" @click="openSaveLibrary">
                  <i class="el-icon-folder-add"></i>存入案件库
                </el-button>
                <el-button class="entry-btn" @click="openCaseLibrary">
                  <i class="el-icon-folder-opened"></i>案件库
                </el-button>
              </div>

              <el-divider content-position="left">批量作业（数据不出端）</el-divider>
              <div class="entry-grid">
                <el-button class="entry-btn" @click="batchVisible = true">
                  <i class="el-icon-s-grid"></i>批量计息（Excel）
                </el-button>
              </div>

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
              <el-form-item class="action-row">
                <el-button type="primary" icon="el-icon-calculator" @click="onSubmit">计算</el-button>
                <el-button type="primary" icon="el-icon-download" @click="exportExcel">导出</el-button>
                <el-button icon="el-icon-document" @click="openStatement">计算说明书</el-button>
              </el-form-item>
            </el-form>
          </el-card>
        </el-col>

        <el-col :xs="24" :sm="24" :md="14" :lg="15" :xl="15" class="workspace-col">
          <el-card shadow="never" class="panel result-card">
            <div slot="header" class="panel-header">
              <i class="el-icon-data-line"></i>
              <span>分段计息结果</span>
            </div>
            <div class="table-scroll">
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
            <p v-if="tableData.length === 0" class="empty-tip">
              填写左侧参数并点击「计算」，分段明细将在此展示
            </p>
          </el-card>
        </el-col>
      </el-row>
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
      logoUrl: require("./assets/logo.png"),
      // 介绍卡折叠状态：桌面端默认展开，移动端默认折叠（mounted 时按视口宽度初始化）
      introActive: [],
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
    // 宽屏默认展开介绍卡，窄屏默认折叠以节省纵向空间
    if (typeof window !== "undefined" && window.innerWidth >= 992) {
      this.introActive = ["intro"];
    }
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

<style scoped>
/* ===== 专业法律深蓝设计 token 已提升至全局 :root（见文件末尾非 scoped 块），供 append-to-body 弹窗继承 ===== */
.app-shell {
  max-width: 1440px;
  margin: 0 auto;
  padding: 20px 22px 40px;
  color: var(--ink);
  text-align: left;
}

/* ===== 顶部品牌区 ===== */
.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
  padding: 22px 26px;
  border-radius: var(--radius);
  background: linear-gradient(135deg, var(--navy-900) 0%, var(--navy-700) 100%);
  box-shadow: var(--shadow);
  color: #fff;
}
.brand {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
}
.brand-logo {
  width: 52px;
  height: 52px;
  border-radius: 12px;
  object-fit: cover;
  background: rgba(255, 255, 255, 0.12);
  padding: 4px;
  flex: none;
}
.brand-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: 1px;
}
.brand-sub {
  margin: 6px 0 0;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.78);
}
.trust-tags {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  margin: 0;
  padding: 0;
  list-style: none;
}
.trust-tags li {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  font-size: 13px;
  border: 1px solid rgba(255, 255, 255, 0.28);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.92);
}
.trust-tags i {
  color: var(--gold);
}

/* ===== 介绍 / 使用说明折叠卡 ===== */
.intro-collapse {
  margin-top: 18px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--card);
  box-shadow: var(--shadow);
}
.intro-collapse >>> .el-collapse-item__header {
  height: 56px;
  line-height: 56px;
  padding: 0 20px;
  font-size: 15px;
  font-weight: 600;
  color: var(--navy-800);
  background: #fbfcfe;
  border-bottom: 1px solid var(--line);
}
.intro-collapse >>> .el-collapse-item__wrap {
  border-bottom: none;
}
.intro-collapse >>> .el-collapse-item__content {
  padding: 20px 22px 24px;
}
.intro-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.intro-title i {
  color: var(--gold);
}
.intro-hint {
  margin-left: 10px;
  font-size: 12px;
  font-weight: 400;
  color: var(--ink-2);
}
.intro-grid {
  display: grid;
  grid-template-columns: 1.2fr 1fr;
  gap: 28px;
}
.intro-col-title {
  margin: 0 0 14px;
  font-size: 14px;
  font-weight: 700;
  color: var(--navy-800);
  padding-left: 10px;
  border-left: 3px solid var(--gold);
}
.feature-list,
.step-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.feature-list li {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 9px 0;
}
.feature-list i {
  margin-top: 3px;
  font-size: 18px;
  color: var(--navy-600);
  flex: none;
}
.feature-list b,
.step-list b {
  display: block;
  font-size: 13.5px;
  color: var(--ink);
}
.feature-list span,
.step-list span {
  font-size: 12.5px;
  color: var(--ink-2);
  line-height: 1.6;
}
.step-list li {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 9px 0;
}
.step-no {
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--navy-800);
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.intro-note {
  margin: 14px 0 0;
  padding: 12px 14px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ink-2);
  background: #f6f8fb;
  border-left: 3px solid var(--navy-600);
  border-radius: 0 8px 8px 0;
}

/* ===== 主工作区 ===== */
.workspace {
  margin-top: 20px;
}
.workspace-col {
  margin-bottom: 20px;
}
.panel {
  border-radius: var(--radius);
  border: 1px solid var(--line);
  box-shadow: var(--shadow);
}
.panel >>> .el-card__header {
  padding: 16px 20px;
  background: linear-gradient(90deg, #f7f9fc 0%, #ffffff 100%);
  border-bottom: 1px solid var(--line);
}
.panel-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 700;
  color: var(--navy-800);
}
.panel-header i {
  color: var(--gold);
  font-size: 18px;
}
.panel >>> .el-card__body {
  padding: 20px;
}

/* 表单 */
.calc-form >>> .el-divider__text {
  font-size: 13px;
  font-weight: 600;
  color: var(--navy-700);
  background: #fff;
}
.field-hint {
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.5;
}

/* 功能入口按钮网格 */
.entry-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 4px;
}
.entry-btn {
  width: 100%;
  margin: 0;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 10px;
}
.entry-btn i {
  font-size: 16px;
  color: var(--navy-600);
}

/* 主操作按钮 */
.action-row >>> .el-form-item__content {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.action-row .el-button {
  margin-left: 0;
}

/* 品牌深蓝主按钮（作用域限定，规避全局污染） */
.app-shell .el-button--primary {
  background-color: var(--navy-700);
  border-color: var(--navy-700);
}
.app-shell .el-button--primary:hover,
.app-shell .el-button--primary:focus {
  background-color: var(--navy-600);
  border-color: var(--navy-600);
}

/* 结果表格 */
.table-scroll {
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.result-card >>> .el-table {
  border-radius: 10px;
}
.empty-tip {
  margin: 26px 0 8px;
  text-align: center;
  font-size: 13px;
  color: var(--ink-2);
}

/* ===== 平板 ===== */
@media (max-width: 991px) {
  .app-shell {
    padding: 14px 14px 32px;
  }
  .intro-grid {
    grid-template-columns: 1fr;
    gap: 18px;
  }
}

/* ===== 手机 ===== */
@media (max-width: 767px) {
  .app-header {
    padding: 18px;
    gap: 14px;
  }
  .brand-logo {
    width: 42px;
    height: 42px;
  }
  .brand-title {
    font-size: 18px;
    letter-spacing: 0;
  }
  .brand-sub {
    font-size: 12px;
  }
  .trust-tags li {
    padding: 5px 10px;
    font-size: 12px;
  }
  .intro-collapse >>> .el-collapse-item__header {
    height: 50px;
    line-height: 50px;
    padding: 0 14px;
  }
  .intro-collapse >>> .el-collapse-item__content {
    padding: 14px;
  }
  .intro-hint {
    display: none;
  }
  .panel >>> .el-card__body {
    padding: 14px;
  }
  /* 表单项 label 顶置，避免固定 104px 挤压输入区 */
  .calc-form >>> .el-form-item__label {
    float: none;
    display: block;
    width: auto !important;
    text-align: left;
    padding: 0 0 6px;
    line-height: 1.4;
  }
  .calc-form >>> .el-form-item__content {
    margin-left: 0 !important;
  }
  /* 入口按钮保持两列但触控高度充足 */
  .entry-btn {
    height: 46px;
    font-size: 13px;
  }
  /* 主操作按钮移动端整行堆叠、全宽易点 */
  .action-row >>> .el-form-item__content {
    flex-direction: column;
  }
  .action-row .el-button {
    width: 100%;
    margin-left: 0;
  }
}
</style>

<!-- 非 scoped 全局基础块：仅放 body 级重置、设计 token 与全屏弹窗适配，选择器严格受限 -->
<style>
/* 设计 token 单点定义：主页与 append-to-body 的全屏弹窗共用同一套深蓝视觉变量 */
:root {
  --navy-900: #102a43;
  --navy-800: #16395c;
  --navy-700: #1e4b7a;
  --navy-600: #2c5f8f;
  --gold: #b08d57;
  --bg: #f3f5f8;
  --card: #ffffff;
  --ink: #1f2d3d;
  --ink-2: #5a6a7e;
  --line: #e3e8ef;
  --radius: 14px;
  --shadow: 0 10px 30px rgba(16, 42, 67, 0.08);
}

body {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
  background: #f3f5f8;
}
* {
  box-sizing: border-box;
}

/* 全屏业务弹窗：flex 列布局撑满整窗，整窗浅灰底，杜绝内容下方露出 dialog 默认纯白断裂带 */
.el-dialog.is-fullscreen {
  display: flex;
  flex-direction: column;
  background: var(--bg);
}

/* 头部白色卡底 + 分隔线，与底部 footer 首尾呼应 */
.el-dialog.is-fullscreen .el-dialog__header {
  flex: none;
  margin: 0;
  padding: 18px 26px;
  background: var(--card);
  border-bottom: 1px solid var(--line);
}

.el-dialog.is-fullscreen .el-dialog__title {
  font-size: 17px;
  font-weight: 700;
  color: var(--navy-900);
}

/* body 占满中间剩余高度并在内部滚动，浅灰底贯穿，footer 始终沉在视口底部 */
.el-dialog.is-fullscreen .el-dialog__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  background: var(--bg);
  padding: 22px 26px;
}

/* 底部固定白栏：顶部分隔线 + 上浮阴影，明确收口 */
.el-dialog.is-fullscreen .el-dialog__footer {
  flex: none;
  padding: 14px 26px;
  background: var(--card);
  border-top: 1px solid var(--line);
  box-shadow: 0 -6px 18px rgba(16, 42, 67, 0.06);
}

/* 关闭按钮强化：深蓝描边、足够点击面、右对齐，hover 反色填充 */
.el-dialog.is-fullscreen .dialog-footer {
  display: flex;
  justify-content: flex-end;
}

.el-dialog.is-fullscreen .dialog-footer .el-button {
  min-width: 128px;
  margin-left: 0;
  padding: 11px 24px;
  font-size: 15px;
  font-weight: 600;
  color: var(--navy-700);
  background: #fff;
  border: 1px solid var(--navy-600);
  border-radius: 10px;
}

.el-dialog.is-fullscreen .dialog-footer .el-button:hover,
.el-dialog.is-fullscreen .dialog-footer .el-button:focus {
  color: #fff;
  background: var(--navy-700);
  border-color: var(--navy-700);
}

/* 全屏业务弹窗在手机端的统一适配：label 顶置、内边距收敛、表格横滚、底部按钮堆叠 */
@media (max-width: 767px) {
  .el-dialog.is-fullscreen {
    border-radius: 0;
  }
  .el-dialog.is-fullscreen .el-dialog__body {
    padding: 14px;
  }
  .el-dialog.is-fullscreen .el-form-item__label {
    float: none;
    display: block;
    width: auto !important;
    text-align: left;
    padding: 0 0 6px;
    line-height: 1.4;
  }
  .el-dialog.is-fullscreen .el-form-item__content {
    margin-left: 0 !important;
  }
  .el-dialog.is-fullscreen .el-dialog__header {
    padding: 14px;
  }
  .el-dialog.is-fullscreen .el-dialog__footer {
    padding: 12px 14px;
  }
  .el-dialog.is-fullscreen .dialog-footer {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .el-dialog.is-fullscreen .dialog-footer .el-button {
    min-width: 0;
    margin-left: 0;
    padding: 10px 16px;
    width: 100%;
  }
}
</style>
