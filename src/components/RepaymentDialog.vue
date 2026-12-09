<template>
  <el-dialog
    title="分期还款冲抵计算（《民法典》第五百六十一条）"
    :visible.sync="dialogVisible"
    fullscreen
    custom-class="repayment-dialog"
    :close-on-click-modal="false"
    append-to-body
  >
    <div class="repay-wrap">
      <!-- 左侧：录入区 -->
      <div class="repay-input">
        <el-form :model="form" label-width="120px">
          <el-form-item label="初始本金(元)">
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
          <el-form-item label="LPR 倍率">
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
        </el-form>

        <div class="list-block">
          <div class="list-head">
            <span>还款明细</span>
            <el-button type="text" icon="el-icon-plus" @click="addRepayment">添加一笔</el-button>
          </div>
          <el-table :data="repayments" size="small" border>
            <el-table-column label="还款日" min-width="150">
              <template slot-scope="scope">
                <el-date-picker
                  v-model="scope.row.date"
                  type="date"
                  placeholder="还款日"
                  value-format="yyyy-MM-dd"
                  style="width: 100%"
                ></el-date-picker>
              </template>
            </el-table-column>
            <el-table-column label="还款额(元)" min-width="130">
              <template slot-scope="scope">
                <el-input v-model="scope.row.amount" type="number"></el-input>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="70" align="center">
              <template slot-scope="scope">
                <el-button type="text" class="row-del" @click="removeRepayment(scope.$index)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div class="list-block">
          <div class="list-head">
            <span>实现债权的费用（选填）</span>
            <el-button type="text" icon="el-icon-plus" @click="addExpense">添加一笔</el-button>
          </div>
          <el-table :data="expenses" size="small" border>
            <el-table-column label="费用发生日" min-width="150">
              <template slot-scope="scope">
                <el-date-picker
                  v-model="scope.row.date"
                  type="date"
                  placeholder="费用日"
                  value-format="yyyy-MM-dd"
                  style="width: 100%"
                ></el-date-picker>
              </template>
            </el-table-column>
            <el-table-column label="费用额(元)" min-width="130">
              <template slot-scope="scope">
                <el-input v-model="scope.row.amount" type="number"></el-input>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="70" align="center">
              <template slot-scope="scope">
                <el-button type="text" class="row-del" @click="removeExpense(scope.$index)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <el-button type="primary" class="calc-btn" @click="calc">开始冲抵计算</el-button>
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
      <div class="repay-output">
        <template v-if="result">
          <el-alert
            :title="result.trace.legalBasis"
            type="info"
            :closable="false"
            class="basis-alert"
          ></el-alert>
          <p class="order-note">
            冲抵顺序：实现债权的费用 → 利息 → 主债务（本金）；溢缴部分不产生负本金。
          </p>
          <div class="stmt-actions">
            <el-button type="success" icon="el-icon-document" @click="genStatement">生成举证说明书</el-button>
          </div>

          <el-descriptions title="汇总" :column="2" border size="small" class="result-box">
            <el-descriptions-item label="初始本金(元)">{{ fmtMoney(result.summary.principal) }}</el-descriptions-item>
            <el-descriptions-item label="累计还款(元)">{{ fmtMoney(result.summary.totalRepaid) }}</el-descriptions-item>
            <el-descriptions-item label="累计费用(元)">{{ fmtMoney(result.summary.totalExpense) }}</el-descriptions-item>
            <el-descriptions-item label="累计计提利息(元)">{{ fmtMoney(result.summary.totalInterestAccrued) }}</el-descriptions-item>
            <el-descriptions-item label="已清偿费用(元)">{{ fmtMoney(result.summary.expenseSettled) }}</el-descriptions-item>
            <el-descriptions-item label="未付费用(元)">{{ fmtMoney(result.summary.expenseOutstanding) }}</el-descriptions-item>
            <el-descriptions-item label="已清偿利息(元)">{{ fmtMoney(result.summary.interestSettled) }}</el-descriptions-item>
            <el-descriptions-item label="未付利息(元)">{{ fmtMoney(result.summary.interestOutstanding) }}</el-descriptions-item>
            <el-descriptions-item label="已清偿本金(元)">{{ fmtMoney(result.summary.principalSettled) }}</el-descriptions-item>
            <el-descriptions-item label="剩余本金(元)">
              <span class="money-strong">{{ fmtMoney(result.summary.principalOutstanding) }}</span>
            </el-descriptions-item>
            <el-descriptions-item v-if="result.summary.totalOverpayment > 0" label="溢缴(元)">
              {{ fmtMoney(result.summary.totalOverpayment) }}
            </el-descriptions-item>
          </el-descriptions>

          <h4 class="table-title">逐笔冲抵明细</h4>
          <el-table :data="result.allocations" size="small" border stripe class="result-box">
            <el-table-column prop="index" label="#" width="48" align="center"></el-table-column>
            <el-table-column prop="date" label="还款日" min-width="110"></el-table-column>
            <el-table-column label="还款额(元)" min-width="110">
              <template slot-scope="scope">{{ fmtMoney(scope.row.amount) }}</template>
            </el-table-column>
            <el-table-column label="冲费用(元)" min-width="100">
              <template slot-scope="scope">{{ fmtMoney(scope.row.toExpense) }}</template>
            </el-table-column>
            <el-table-column label="冲利息(元)" min-width="100">
              <template slot-scope="scope">{{ fmtMoney(scope.row.toInterest) }}</template>
            </el-table-column>
            <el-table-column label="冲本金(元)" min-width="100">
              <template slot-scope="scope">{{ fmtMoney(scope.row.toPrincipal) }}</template>
            </el-table-column>
            <el-table-column label="溢缴(元)" min-width="90">
              <template slot-scope="scope">{{ fmtMoney(scope.row.overpayment) }}</template>
            </el-table-column>
          </el-table>

          <h4 class="table-title">分段计息轨迹（按剩余本金与调息日切分）</h4>
          <el-table :data="result.periods" size="small" border stripe class="result-box">
            <el-table-column prop="index" label="#" width="48" align="center"></el-table-column>
            <el-table-column prop="start" label="起算日" min-width="105"></el-table-column>
            <el-table-column prop="end" label="截止日" min-width="105"></el-table-column>
            <el-table-column prop="days" label="天数" width="70" align="center"></el-table-column>
            <el-table-column label="年利率(%)" width="95" align="center">
              <template slot-scope="scope">{{ fmtNum(scope.row.ratePct) }}</template>
            </el-table-column>
            <el-table-column label="来源" width="90" align="center">
              <template slot-scope="scope">{{ sourceLabel(scope.row.source) }}</template>
            </el-table-column>
            <el-table-column label="期初本金(元)" min-width="120">
              <template slot-scope="scope">{{ fmtMoney(scope.row.beginningPrincipal) }}</template>
            </el-table-column>
            <el-table-column label="本段利息(元)" min-width="110">
              <template slot-scope="scope">{{ fmtMoney(scope.row.interest) }}</template>
            </el-table-column>
          </el-table>
        </template>
        <el-empty v-else description="填写左侧要素后开始计算"></el-empty>
      </div>
    </div>

    <div slot="footer" class="dialog-footer">
      <el-button @click="dialogVisible = false">关闭</el-button>
    </div>
  </el-dialog>
</template>

<script>
import { calcRepaymentAllocation, buildRepaymentRateSchedule, buildRepaymentStatement } from "../engine";

export default {
  name: "RepaymentDialog",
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
        multiplier: 1,
      },
      options: { convention: "ACT/365", includeEndDate: true },
      repayments: [{ date: "", amount: null }],
      expenses: [],
      result: null,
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
    addRepayment() {
      this.repayments.push({ date: "", amount: null });
    },
    removeRepayment(index) {
      this.repayments.splice(index, 1);
    },
    addExpense() {
      this.expenses.push({ date: "", amount: null });
    },
    removeExpense(index) {
      this.expenses.splice(index, 1);
    },
    // 仅保留填写完整的条目，并按日期升序排列（引擎要求升序，UI 容错排序）
    normalizeEvents(rows) {
      return rows
        .filter((r) => r.date && r.amount !== null && r.amount !== "" && Number(r.amount) > 0)
        .slice()
        .sort((a, b) => (a.date < b.date ? -1 : 1))
        .map((r) => ({ date: r.date, amount: Number(r.amount) }));
    },
    calc() {
      this.error = "";
      this.result = null;

      const schedule = buildRepaymentRateSchedule({
        timeline: this.timeline,
        lprY: this.form.lprY,
        endDate: this.form.endDate,
        multiplier: this.form.multiplier,
      });

      const r = calcRepaymentAllocation({
        principal: this.form.principal,
        startDate: this.form.startDate,
        endDate: this.form.endDate,
        rateSchedule: schedule,
        repayments: this.normalizeEvents(this.repayments),
        expenses: this.normalizeEvents(this.expenses),
        options: { ...this.options },
      });

      if (!r.ok) {
        this.error = r.message;
        return;
      }
      this.result = r;
    },
    sourceLabel(source) {
      if (source === "benchmark") return "央行基准";
      if (source === "lpr") return "LPR";
      return "—";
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
    // 构建统一文书模型并交由父组件打开预览弹窗（预览内可打印 / 导出 Word）
    genStatement() {
      const built = buildRepaymentStatement({ result: this.result, meta: this.meta });
      if (!built.ok) {
        this.$message.error(built.message || "生成举证说明书失败");
        return;
      }
      this.$emit("open-statement", built.statement);
    },
  },
};
</script>

<style scoped>
.repay-wrap {
  display: flex;
  gap: 22px;
  align-items: stretch;
  max-width: 1400px;
  min-height: 100%;
  margin: 0 auto;
}

.repay-input,
.repay-output {
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  padding: 20px 22px;
}

.repay-input {
  flex: 0 0 440px;
  max-width: 440px;
}

.repay-output {
  flex: 1 1 auto;
  min-width: 0;
}

/* 窄屏 / 平板竖屏：双栏改为上下堆叠，避免固定 440 输入栏溢出 */
@media (max-width: 960px) {
  .repay-wrap {
    flex-direction: column;
  }
  .repay-input,
  .repay-output {
    flex: none;
    max-width: none;
    width: 100%;
  }
  .repay-output {
    min-height: auto;
  }
}

.list-block {
  margin: 14px 0;
}

.list-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-weight: 700;
  margin-bottom: 6px;
  color: #1f2329;
}

.row-del {
  color: #c02a26;
}

.calc-btn {
  margin-top: 8px;
}

.result-alert {
  margin-top: 12px;
}

.basis-alert {
  margin-bottom: 8px;
}

.order-note {
  margin: 0 0 14px;
  color: #4e5969;
  font-size: 13px;
}

.result-box {
  margin-bottom: 18px;
}

.table-title {
  margin: 6px 0 8px;
  font-size: 14px;
  color: #1f2329;
}

.money-strong {
  font-weight: 700;
  color: #c02a26;
  font-variant-numeric: tabular-nums;
}

.stmt-actions {
  margin: 4px 0 14px;
}
</style>
