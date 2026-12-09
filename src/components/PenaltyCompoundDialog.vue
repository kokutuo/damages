<template>
  <el-dialog
    title="罚息 / 复利 / 正常利息组合计算（三费分列）"
    :visible.sync="dialogVisible"
    fullscreen
    custom-class="penalty-compound-dialog"
    :close-on-click-modal="false"
    append-to-body
  >
    <div class="pc-wrap">
      <!-- 左侧：录入区 -->
      <div class="pc-input">
        <el-form :model="form" label-width="120px">
          <el-form-item label="债权本金(元)">
            <el-input v-model="form.principal" type="number"></el-input>
          </el-form-item>
          <el-form-item label="起息日">
            <el-date-picker
              v-model="form.startDate"
              type="date"
              placeholder="起息日"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item label="截止日">
            <el-date-picker
              v-model="form.endDate"
              type="date"
              placeholder="截止日"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item label="适用 LPR 档次">
            <el-select v-model="form.lprY" style="width: 100%">
              <el-option label="一年期" value="oneY"></el-option>
              <el-option label="五年期" value="fiveY"></el-option>
            </el-select>
          </el-form-item>
          <el-form-item label="利率方式">
            <el-radio-group v-model="form.rateMode">
              <el-radio label="multiplier">LPR 倍率</el-radio>
              <el-radio label="spread">加点 BP</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item v-if="form.rateMode === 'spread'" key="spread-bp" label="加点 BP">
            <el-input v-model.number="form.spreadBp" type="number" placeholder="可正可负，如 50 或 -30"></el-input>
            <div class="field-hint">1 BP = 0.01%，执行利率 = 当期 LPR + BP/100，固定点差随 LPR 浮动</div>
          </el-form-item>
          <el-form-item v-else key="multiplier-rate" label="LPR倍率">
            <el-input v-model="form.multiplier" type="number"></el-input>
          </el-form-item>
          <el-form-item label="天数惯例">
            <el-select v-model="options.convention" style="width: 100%">
              <el-option label="ACT/365（实际天数/365，默认）" value="ACT/365"></el-option>
              <el-option label="ACT/360（实际天数/360）" value="ACT/360"></el-option>
              <el-option label="30/360（每月30天/每年360天）" value="30/360"></el-option>
            </el-select>
          </el-form-item>
          <el-form-item label="含截止日">
            <el-switch v-model="options.includeEndDate"></el-switch>
          </el-form-item>

          <el-divider content-position="left">计提费用开关</el-divider>
          <el-form-item label="正常利息">
            <el-switch v-model="charge.interest"></el-switch>
            <span class="field-hint inline-hint">对全程按执行利率计提（单利）</span>
          </el-form-item>
          <el-form-item label="罚息">
            <el-switch v-model="charge.penalty"></el-switch>
            <span class="field-hint inline-hint">仅逾期段，利率=执行利率×(1+上浮)</span>
          </el-form-item>
          <el-form-item v-if="charge.penalty" key="overdue-date" label="逾期起始日">
            <el-date-picker
              v-model="overdueStartDate"
              type="date"
              placeholder="逾期起始日"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item v-if="charge.penalty" key="penalty-markup" label="罚息上浮比例">
            <el-input v-model.number="penaltyMarkup" type="number" placeholder="默认 0.5"></el-input>
            <div class="field-hint">罚息因子 = 1 + 上浮比例（0.5 即按执行利率 1.5 倍计罚息）</div>
          </el-form-item>
          <el-form-item label="按月复利">
            <el-switch v-model="charge.compound"></el-switch>
            <span class="field-hint inline-hint">仅对未付正常利息，按起息日每月对日滚动</span>
          </el-form-item>
        </el-form>

        <el-button type="primary" class="calc-btn" @click="calc">开始组合计算</el-button>
        <el-alert
          v-if="error"
          :title="error"
          type="error"
          show-icon
          :closable="false"
          class="result-alert"
        ></el-alert>
      </div>

      <!-- 右侧：结果区 -->
      <div class="pc-output">
        <template v-if="result">
          <el-alert
            title="三费分列：正常利息对全程计提；罚息仅逾期段且与正常利息并列；复利仅以未付正常利息为基数，罚息与复利本身不进复利基数。"
            type="info"
            :closable="false"
            class="basis-alert"
          ></el-alert>

          <div class="stmt-actions">
            <el-button type="success" icon="el-icon-document" @click="genStatement">生成举证说明书</el-button>
          </div>

          <el-descriptions title="三费汇总" :column="2" border size="small" class="result-box">
            <el-descriptions-item label="债权本金(元)">{{ fmtMoney(result.summary.principal) }}</el-descriptions-item>
            <el-descriptions-item label="合计应计(元)">
              <span class="money-strong">{{ fmtMoney(result.summary.totalAccrued) }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="正常利息(元)">{{ fmtMoney(result.summary.normalInterest.accrued) }}</el-descriptions-item>
            <el-descriptions-item label="正常利息未付(元)">{{ fmtMoney(result.summary.normalInterest.unpaid) }}</el-descriptions-item>
            <el-descriptions-item label="罚息(元)">{{ fmtMoney(result.summary.penaltyInterest.accrued) }}</el-descriptions-item>
            <el-descriptions-item label="罚息未付(元)">{{ fmtMoney(result.summary.penaltyInterest.unpaid) }}</el-descriptions-item>
            <el-descriptions-item label="复利(元)">{{ fmtMoney(result.summary.compoundInterest.accrued) }}</el-descriptions-item>
            <el-descriptions-item label="复利未付(元)">{{ fmtMoney(result.summary.compoundInterest.unpaid) }}</el-descriptions-item>
            <el-descriptions-item label="计息天数 / 切片数">{{ result.summary.totalDays }} 天 / {{ result.summary.sliceCount }} 段</el-descriptions-item>
            <el-descriptions-item label="逾期天数 / 罚息因子">{{ result.summary.overdueDays }} 天 / {{ fmtNum(result.summary.penaltyFactor, 4) }}</el-descriptions-item>
          </el-descriptions>

          <div class="reconcile-head">
            <h4 class="table-title no-margin">逐切片计息轨迹（调息日∪逾期日∪按月对日切分）</h4>
            <el-button type="success" size="mini" @click="runReconcile">反向核对</el-button>
          </div>
          <el-table :data="result.slices" size="small" border stripe class="result-box">
            <el-table-column prop="index" label="#" width="44" align="center"></el-table-column>
            <el-table-column prop="start" label="起算日" min-width="96"></el-table-column>
            <el-table-column prop="end" label="截止日" min-width="96"></el-table-column>
            <el-table-column prop="days" label="天数" width="58" align="center"></el-table-column>
            <el-table-column label="执行利率(%)" width="92" align="center">
              <template slot-scope="scope">{{ fmtNum(scope.row.ratePct) }}</template>
            </el-table-column>
            <el-table-column label="逾期" width="58" align="center">
              <template slot-scope="scope">
                <el-tag v-if="scope.row.isOverdue" type="danger" size="mini">逾</el-tag>
                <span v-else>—</span>
              </template>
            </el-table-column>
            <el-table-column label="正常利息(元)" min-width="100">
              <template slot-scope="scope">{{ fmtMoney(scope.row.normalInterest) }}</template>
            </el-table-column>
            <el-table-column label="罚息(元)" min-width="100">
              <template slot-scope="scope">{{ fmtMoney(scope.row.penaltyInterest) }}</template>
            </el-table-column>
          </el-table>

          <template v-if="result.compoundPeriods.length">
            <h4 class="table-title">按月结息周期与复利滚动（基数仅未付正常利息 U）</h4>
            <el-table :data="result.compoundPeriods" size="small" border stripe class="result-box">
              <el-table-column prop="index" label="#" width="44" align="center"></el-table-column>
              <el-table-column prop="start" label="周期起" min-width="96"></el-table-column>
              <el-table-column prop="end" label="周期止" min-width="96"></el-table-column>
              <el-table-column prop="days" label="天数" width="58" align="center"></el-table-column>
              <el-table-column label="期首U(元)" min-width="100">
                <template slot-scope="scope">{{ fmtMoney(scope.row.uBegin) }}</template>
              </el-table-column>
              <el-table-column label="本期正常利息(元)" min-width="120">
                <template slot-scope="scope">{{ fmtMoney(scope.row.normalInterest) }}</template>
              </el-table-column>
              <el-table-column label="本期复利(元)" min-width="105">
                <template slot-scope="scope">{{ fmtMoney(scope.row.compoundInterest) }}</template>
              </el-table-column>
              <el-table-column label="期末U(元)" min-width="100">
                <template slot-scope="scope">{{ fmtMoney(scope.row.uEnd) }}</template>
              </el-table-column>
            </el-table>
          </template>

          <template v-if="reconcileReport">
            <div class="reconcile-head">
              <h4 class="table-title no-margin">反向核对报告</h4>
              <el-tag :type="reconcileReport.passed ? 'success' : 'danger'" size="medium">
                {{ reconcileReport.passed ? "全部通过" : "存在未通过项" }}
              </el-tag>
            </div>
            <el-table :data="reconcileReport.checks" size="small" border class="result-box">
              <el-table-column prop="label" label="核对项" min-width="180"></el-table-column>
              <el-table-column label="结果" width="90" align="center">
                <template slot-scope="scope">
                  <el-tag v-if="scope.row.skipped" type="info" size="mini">跳过</el-tag>
                  <el-tag v-else :type="scope.row.passed ? 'success' : 'danger'" size="mini">
                    {{ scope.row.passed ? "通过" : "未通过" }}
                  </el-tag>
                </template>
              </el-table-column>
              <el-table-column label="说明">
                <template slot-scope="scope">
                  <div v-for="(d, i) in scope.row.details" :key="i" class="check-detail">{{ d }}</div>
                </template>
              </el-table-column>
            </el-table>
          </template>
        </template>
        <el-empty v-else description="填写左侧要素并选择计提费用后开始计算"></el-empty>
      </div>
    </div>

    <div slot="footer" class="dialog-footer">
      <el-button @click="dialogVisible = false">关闭</el-button>
    </div>
  </el-dialog>
</template>

<script>
import {
  calcPenaltyCompound,
  buildRepaymentRateSchedule,
  reconcilePenaltyCompound,
  buildPenaltyCompoundStatement,
} from "../engine";

export default {
  name: "PenaltyCompoundDialog",
  props: {
    visible: {
      type: Boolean,
      required: true,
    },
    // 已合并 LPR 与央行基准、按日期倒序且带 source 的利率时间线
    timeline: {
      type: Array,
      default: () => [],
    },
    // 案件首部信息与生成日期，由父组件统一注入
    meta: {
      type: Object,
      default: () => ({}),
    },
  },
  data() {
    return {
      form: {
        principal: null,
        startDate: "",
        endDate: "",
        lprY: "oneY",
        rateMode: "multiplier",
        multiplier: 1,
        spreadBp: 0,
      },
      options: { convention: "ACT/365", includeEndDate: true },
      charge: { interest: true, penalty: false, compound: false },
      overdueStartDate: "",
      penaltyMarkup: 0.5,
      result: null,
      reconcileReport: null,
      error: "",
    };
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
  },
  methods: {
    calc() {
      this.error = "";
      this.result = null;
      this.reconcileReport = null;

      const schedule = buildRepaymentRateSchedule({
        timeline: this.timeline,
        lprY: this.form.lprY,
        endDate: this.form.endDate,
        multiplier: this.form.multiplier,
        rateMode: this.form.rateMode,
        spreadBp: this.form.spreadBp,
      });

      const r = calcPenaltyCompound({
        principal: this.form.principal,
        startDate: this.form.startDate,
        endDate: this.form.endDate,
        rateSchedule: schedule,
        options: { ...this.options },
        charge: { ...this.charge },
        overdueStartDate: this.charge.penalty ? this.overdueStartDate : null,
        penaltyMarkup: this.penaltyMarkup,
      });

      if (!r.ok) {
        this.error = r.message;
        return;
      }
      this.result = r;
    },
    runReconcile() {
      if (!this.result) return;
      this.reconcileReport = reconcilePenaltyCompound({ result: this.result });
    },
    // 先以当前结果独立反向核对，再构建统一文书模型，交由父组件打开预览（预览内可打印 / 导出 Word）
    genStatement() {
      if (!this.result) return;
      const report = reconcilePenaltyCompound({
        result: this.result,
        meta: { reconciledAt: this.meta.generatedAt },
      });
      if (report.ok) this.reconcileReport = report;
      const built = buildPenaltyCompoundStatement({
        result: this.result,
        reconcileReport: report.ok ? report : null,
        meta: this.meta,
      });
      if (!built.ok) {
        this.$message.error(built.message || "生成举证说明书失败");
        return;
      }
      this.$emit("open-statement", built.statement);
    },
    fmtMoney(v) {
      return Number(v).toLocaleString("zh-CN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    },
    fmtNum(v, digits = 6) {
      const n = Number(v);
      return Number.isFinite(n) ? String(Number(n.toFixed(digits))) : "—";
    },
  },
};
</script>

<style scoped>
.pc-wrap {
  display: flex;
  gap: 22px;
  align-items: stretch;
  max-width: 1400px;
  min-height: 100%;
  margin: 0 auto;
}

.pc-input,
.pc-output {
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  padding: 20px 22px;
}

.pc-input {
  flex: 0 0 440px;
  max-width: 440px;
}

.pc-output {
  flex: 1 1 auto;
  min-width: 0;
}

/* 窄屏 / 平板竖屏：双栏改为上下堆叠，避免固定 440 输入栏溢出 */
@media (max-width: 960px) {
  .pc-wrap {
    flex-direction: column;
  }
  .pc-input,
  .pc-output {
    flex: none;
    max-width: none;
    width: 100%;
  }
  .pc-output {
    min-height: auto;
  }
}

.field-hint {
  font-size: 12px;
  color: #86909c;
  line-height: 1.4;
}

.inline-hint {
  margin-left: 10px;
}

.calc-btn {
  margin-top: 8px;
}

.result-alert {
  margin-top: 12px;
}

.basis-alert {
  margin-bottom: 12px;
}

.stmt-actions {
  margin: 0 0 14px;
}

.result-box {
  margin-bottom: 18px;
}

.table-title {
  margin: 6px 0 8px;
  font-size: 14px;
  color: #1f2329;
}

.no-margin {
  margin: 0;
}

.reconcile-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.check-detail {
  font-size: 12px;
  color: #4e5969;
  line-height: 1.5;
}

.money-strong {
  font-weight: 700;
  color: #c02a26;
  font-variant-numeric: tabular-nums;
}
</style>
