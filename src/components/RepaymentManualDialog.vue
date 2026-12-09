<template>
  <el-dialog
    title="手动还款分段计算（四分量录入，不自动冲抵）"
    :visible.sync="dialogVisible"
    fullscreen
    custom-class="repayment-manual-dialog"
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
        </el-form>

        <div class="list-block">
          <div class="list-head">
            <span>手动还款明细（四分量，可只填部分）</span>
            <el-button type="text" icon="el-icon-plus" @click="addRepayment">添加一笔</el-button>
          </div>
          <el-table :data="repayments" size="small" border>
            <el-table-column label="还款日" min-width="140">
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
            <el-table-column label="还本金" min-width="110">
              <template slot-scope="scope">
                <el-input v-model="scope.row.payPrincipal" type="number" placeholder="0"></el-input>
              </template>
            </el-table-column>
            <el-table-column label="还利息" min-width="100">
              <template slot-scope="scope">
                <el-input v-model="scope.row.payInterest" type="number" placeholder="0"></el-input>
              </template>
            </el-table-column>
            <el-table-column label="还罚息" min-width="100">
              <template slot-scope="scope">
                <el-input v-model="scope.row.payPenalty" type="number" placeholder="0"></el-input>
              </template>
            </el-table-column>
            <el-table-column label="还复利" min-width="100">
              <template slot-scope="scope">
                <el-input v-model="scope.row.payCompound" type="number" placeholder="0"></el-input>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="64" align="center">
              <template slot-scope="scope">
                <el-button type="text" class="row-del" @click="removeRepayment(scope.$index)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
          <div class="list-tip">
            仅「还本金」递减剩余本金并切分计息区间；还利息/罚息/复利只抵减对应应计项。分量不强制求和，留空按 0。
          </div>
        </div>

        <el-button type="primary" class="calc-btn" @click="calc">开始分段计算</el-button>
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
            title="手动口径：不适用《民法典》第五百六十一条自动冲抵，分量归属以录入为准；还款日次日起按剩余本金计息。"
            type="info"
            :closable="false"
            class="basis-alert"
          ></el-alert>

          <el-descriptions title="汇总" :column="2" border size="small" class="result-box">
            <el-descriptions-item label="初始本金(元)">{{ fmtMoney(result.summary.principal) }}</el-descriptions-item>
            <el-descriptions-item label="剩余本金(元)">
              <span class="money-strong">{{ fmtMoney(result.summary.principalOutstanding) }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="应计正常利息(元)">{{ fmtMoney(result.summary.accruedNormalInterest) }}</el-descriptions-item>
            <el-descriptions-item label="利息未付余额(元)">{{ fmtMoney(result.summary.interestOutstanding) }}</el-descriptions-item>
            <el-descriptions-item label="已还本金(元)">{{ fmtMoney(result.summary.paidPrincipal) }}</el-descriptions-item>
            <el-descriptions-item label="已还利息(元)">{{ fmtMoney(result.summary.paidInterest) }}</el-descriptions-item>
            <el-descriptions-item label="已还罚息(元)">{{ fmtMoney(result.summary.paidPenalty) }}</el-descriptions-item>
            <el-descriptions-item label="已还复利(元)">{{ fmtMoney(result.summary.paidCompound) }}</el-descriptions-item>
            <el-descriptions-item label="还款总额(元)">{{ fmtMoney(result.summary.totalRepaid) }}</el-descriptions-item>
            <el-descriptions-item label="计息天数 / 分段数">{{ result.summary.totalDays }} 天 / {{ result.summary.periodCount }} 段</el-descriptions-item>
          </el-descriptions>

          <h4 class="table-title">逐笔还款与本金变动</h4>
          <el-table :data="result.payments" size="small" border stripe class="result-box">
            <el-table-column prop="index" label="#" width="44" align="center"></el-table-column>
            <el-table-column prop="date" label="还款日" min-width="100"></el-table-column>
            <el-table-column label="还本金(元)" min-width="95">
              <template slot-scope="scope">{{ fmtMoney(scope.row.payPrincipal) }}</template>
            </el-table-column>
            <el-table-column label="还利息(元)" min-width="95">
              <template slot-scope="scope">{{ fmtMoney(scope.row.payInterest) }}</template>
            </el-table-column>
            <el-table-column label="还罚息(元)" min-width="95">
              <template slot-scope="scope">{{ fmtMoney(scope.row.payPenalty) }}</template>
            </el-table-column>
            <el-table-column label="还复利(元)" min-width="95">
              <template slot-scope="scope">{{ fmtMoney(scope.row.payCompound) }}</template>
            </el-table-column>
            <el-table-column label="还款前本金(元)" min-width="110">
              <template slot-scope="scope">{{ fmtMoney(scope.row.principalBefore) }}</template>
            </el-table-column>
            <el-table-column label="还款后本金(元)" min-width="110">
              <template slot-scope="scope">{{ fmtMoney(scope.row.principalAfter) }}</template>
            </el-table-column>
          </el-table>

          <h4 class="table-title">分段计息轨迹（按剩余本金与调息日切分）</h4>
          <el-table :data="result.periods" size="small" border stripe class="result-box">
            <el-table-column prop="index" label="#" width="44" align="center"></el-table-column>
            <el-table-column prop="start" label="起算日" min-width="100"></el-table-column>
            <el-table-column prop="end" label="截止日" min-width="100"></el-table-column>
            <el-table-column prop="days" label="天数" width="64" align="center"></el-table-column>
            <el-table-column label="执行利率(%)" width="95" align="center">
              <template slot-scope="scope">{{ fmtNum(scope.row.ratePct) }}</template>
            </el-table-column>
            <el-table-column label="来源" width="84" align="center">
              <template slot-scope="scope">{{ sourceLabel(scope.row.source) }}</template>
            </el-table-column>
            <el-table-column label="期初本金(元)" min-width="115">
              <template slot-scope="scope">{{ fmtMoney(scope.row.beginningPrincipal) }}</template>
            </el-table-column>
            <el-table-column label="本段利息(元)" min-width="105">
              <template slot-scope="scope">{{ fmtMoney(scope.row.interest) }}</template>
            </el-table-column>
          </el-table>
        </template>
        <el-empty v-else description="填写左侧要素与还款明细后开始计算"></el-empty>
      </div>
    </div>

    <div slot="footer" class="dialog-footer">
      <el-button @click="dialogVisible = false">关闭</el-button>
    </div>
  </el-dialog>
</template>

<script>
import { calcManualRepayment, buildRepaymentRateSchedule } from "../engine";

function emptyRow() {
  return {
    date: "",
    payPrincipal: null,
    payInterest: null,
    payPenalty: null,
    payCompound: null,
  };
}

export default {
  name: "RepaymentManualDialog",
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
      repayments: [emptyRow()],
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
      this.repayments.push(emptyRow());
    },
    removeRepayment(index) {
      this.repayments.splice(index, 1);
    },
    // 仅保留已选日期的行并按日期升序（引擎要求升序，UI 容错排序）；分量留空交给引擎按 0 归一
    normalizeRepayments(rows) {
      return rows
        .filter((r) => r.date)
        .slice()
        .sort((a, b) => (a.date < b.date ? -1 : 1))
        .map((r) => ({
          date: r.date,
          payPrincipal: r.payPrincipal,
          payInterest: r.payInterest,
          payPenalty: r.payPenalty,
          payCompound: r.payCompound,
        }));
    },
    calc() {
      this.error = "";
      this.result = null;

      const schedule = buildRepaymentRateSchedule({
        timeline: this.timeline,
        lprY: this.form.lprY,
        endDate: this.form.endDate,
        multiplier: this.form.multiplier,
        rateMode: this.form.rateMode,
        spreadBp: this.form.spreadBp,
      });

      const r = calcManualRepayment({
        principal: this.form.principal,
        startDate: this.form.startDate,
        endDate: this.form.endDate,
        rateSchedule: schedule,
        repayments: this.normalizeRepayments(this.repayments),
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

.list-tip {
  margin-top: 6px;
  font-size: 12px;
  color: #86909c;
  line-height: 1.5;
}

.field-hint {
  font-size: 12px;
  color: #86909c;
  line-height: 1.4;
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
  margin-bottom: 12px;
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
</style>
