<template>
  <el-dialog
    title="法定专项计息"
    :visible.sync="dialogVisible"
    fullscreen
    custom-class="statutory-dialog"
    :close-on-click-modal="false"
    append-to-body
  >
    <div class="statutory-shell">
    <!-- 三类专项共用的天数口径；均为固定利率整段计息，不涉及复利 -->
    <div class="shared-options">
      <span class="shared-label">计息口径：</span>
      <el-select v-model="options.convention" style="width: 220px">
        <el-option label="ACT/365（实际天数/365，默认）" value="ACT/365"></el-option>
        <el-option label="ACT/360（实际天数/360）" value="ACT/360"></el-option>
        <el-option label="30/360（每月30天/每年360天）" value="30/360"></el-option>
      </el-select>
      <span class="shared-switch">
        含截止日
        <el-switch v-model="options.includeEndDate"></el-switch>
      </span>
    </div>

    <el-tabs v-model="activeTab">
      <!-- 一、迟延履行加倍部分债务利息 -->
      <el-tab-pane label="加倍债务利息" name="double">
        <div class="tab-grid">
        <div class="tab-form">
        <el-form :model="doubleForm" label-width="140px" class="calc-form">
          <el-form-item label="未清偿金钱债务(元)">
            <el-input v-model="doubleForm.principal" type="number"></el-input>
          </el-form-item>
          <el-form-item label="履行期间届满之日">
            <el-date-picker
              v-model="doubleForm.startDate"
              type="date"
              placeholder="起算日"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item label="履行完毕之日">
            <el-date-picker
              v-model="doubleForm.endDate"
              type="date"
              placeholder="截止日"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item>
            <el-button type="primary" @click="calcDouble">计算加倍利息</el-button>
          </el-form-item>
        </el-form>
        </div>
        <div class="tab-result">
        <el-alert
          v-if="doubleError"
          :title="doubleError"
          type="error"
          show-icon
          :closable="false"
          class="result-alert"
        ></el-alert>
        <el-descriptions
          v-if="doubleResult"
          title="计算结果（仅加倍部分）"
          :column="1"
          border
          class="result-box"
        >
          <el-descriptions-item label="金钱债务(元)">{{ fmtMoney(doubleResult.principal) }}</el-descriptions-item>
          <el-descriptions-item label="迟延天数">{{ doubleResult.days }} 天</el-descriptions-item>
          <el-descriptions-item label="日利率">万分之一点七五（{{ doubleResult.dailyRate }}）</el-descriptions-item>
          <el-descriptions-item label="折算年化利率">{{ fmtNum(doubleResult.annualRatePct, 4) }}%</el-descriptions-item>
          <el-descriptions-item label="代入算式">{{ doubleResult.formula }}</el-descriptions-item>
          <el-descriptions-item label="加倍部分债务利息(元)">
            <span class="money-strong">{{ fmtMoney(doubleResult.interest) }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="法律依据">{{ doubleResult.legalBasis }}</el-descriptions-item>
        </el-descriptions>
        <div v-if="doubleResult" class="stmt-actions">
          <el-button type="success" icon="el-icon-document" @click="genDoubleStatement">生成举证说明书</el-button>
        </div>
        <p class="tip-note">注：本功能仅计算加倍部分，一般债务利息请在主页面分段计算，两者并列、不相加。</p>
        </div>
        </div>
      </el-tab-pane>

      <!-- 二、民间借贷四倍 LPR 保护上限 -->
      <el-tab-pane label="民间借贷四倍LPR上限" name="cap">
        <div class="tab-grid">
        <div class="tab-form">
        <el-form :model="capForm" label-width="140px" class="calc-form">
          <el-form-item label="合同成立日期">
            <el-date-picker
              v-model="capForm.contractDate"
              type="date"
              placeholder="锚定合同成立时一年期 LPR"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item label="约定年化利率(%)">
            <el-input v-model="capForm.agreedRate" type="number" placeholder="选填，用于判定是否超限"></el-input>
          </el-form-item>
          <el-form-item label="本金(元)">
            <el-input v-model="capForm.principal" type="number" placeholder="选填，填写后按上限计息"></el-input>
          </el-form-item>
          <el-form-item label="计息起算日">
            <el-date-picker
              v-model="capForm.startDate"
              type="date"
              placeholder="选填"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item label="计息截止日">
            <el-date-picker
              v-model="capForm.endDate"
              type="date"
              placeholder="选填"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item>
            <el-button type="primary" @click="calcCap">计算保护上限</el-button>
          </el-form-item>
        </el-form>
        </div>
        <div class="tab-result">
        <el-alert
          v-if="capError"
          :title="capError"
          type="error"
          show-icon
          :closable="false"
          class="result-alert"
        ></el-alert>
        <template v-if="capResult.cap">
          <el-descriptions title="四倍 LPR 司法保护上限" :column="1" border class="result-box">
            <el-descriptions-item label="合同成立日">{{ capResult.cap.contractDate }}</el-descriptions-item>
            <el-descriptions-item :label="'适用一年期 LPR（公布日 ' + capResult.cap.sourceDate + '）'">
              {{ capResult.cap.oneYearLpr }}%
            </el-descriptions-item>
            <el-descriptions-item label="保护上限（×4 固定年化）">
              <span class="money-strong">{{ fmtNum(capResult.cap.capRatePct) }}%</span>
            </el-descriptions-item>
            <el-descriptions-item label="法律依据">{{ capResult.cap.legalBasis }}</el-descriptions-item>
          </el-descriptions>

          <el-descriptions
            v-if="capResult.evaluation"
            title="约定利率合规判定"
            :column="1"
            border
            class="result-box"
          >
            <el-descriptions-item label="约定年化利率">{{ fmtNum(capResult.evaluation.agreedRatePct) }}%</el-descriptions-item>
            <el-descriptions-item label="是否受保护">
              <el-tag :type="capResult.evaluation.withinCap ? 'success' : 'danger'">
                {{ capResult.evaluation.withinCap ? "未超限，受司法保护" : "超出保护上限" }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item v-if="!capResult.evaluation.withinCap" label="超出幅度">
              {{ fmtNum(capResult.evaluation.excessRatePct) }}%（超出部分不予保护）
            </el-descriptions-item>
          </el-descriptions>

          <el-descriptions
            v-if="capResult.interest"
            title="按上限利率计息"
            :column="1"
            border
            class="result-box"
          >
            <el-descriptions-item label="计息天数">{{ capResult.interest.days }} 天</el-descriptions-item>
            <el-descriptions-item label="代入算式">{{ capResult.interest.formula }}</el-descriptions-item>
            <el-descriptions-item label="利息(元)">
              <span class="money-strong">{{ fmtMoney(capResult.interest.interest) }}</span>
            </el-descriptions-item>
          </el-descriptions>
          <div class="stmt-actions">
            <el-button type="success" icon="el-icon-document" @click="genCapStatement">生成举证说明书</el-button>
          </div>
        </template>
        </div>
        </div>
      </el-tab-pane>

      <!-- 三、买卖合同逾期付款加计 -->
      <el-tab-pane label="买卖合同逾期加计" name="sales">
        <div class="tab-grid">
        <div class="tab-form">
        <el-form :model="salesForm" label-width="140px" class="calc-form">
          <el-form-item label="逾期未付价款(元)">
            <el-input v-model="salesForm.principal" type="number"></el-input>
          </el-form-item>
          <el-form-item label="违约行为发生日">
            <el-date-picker
              v-model="salesForm.breachDate"
              type="date"
              placeholder="锚定违约发生时一年期 LPR"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item label="加计比例">
            <el-select v-model="salesForm.surcharge" style="width: 100%">
              <el-option :value="0.3" label="加计 30%"></el-option>
              <el-option :value="0.4" label="加计 40%"></el-option>
              <el-option :value="0.5" label="加计 50%（默认，取上限）"></el-option>
            </el-select>
          </el-form-item>
          <el-form-item label="逾期计息起算日">
            <el-date-picker
              v-model="salesForm.startDate"
              type="date"
              placeholder="起算日"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item label="逾期计息截止日">
            <el-date-picker
              v-model="salesForm.endDate"
              type="date"
              placeholder="截止日"
              value-format="yyyy-MM-dd"
              style="width: 100%"
            ></el-date-picker>
          </el-form-item>
          <el-form-item>
            <el-button type="primary" @click="calcSales">计算逾期利息</el-button>
          </el-form-item>
        </el-form>
        </div>
        <div class="tab-result">
        <el-alert
          v-if="salesError"
          :title="salesError"
          type="error"
          show-icon
          :closable="false"
          class="result-alert"
        ></el-alert>
        <el-descriptions
          v-if="salesResult"
          title="计算结果"
          :column="1"
          border
          class="result-box"
        >
          <el-descriptions-item :label="'适用一年期 LPR（公布日 ' + salesResult.sourceDate + '）'">
            {{ salesResult.oneYearLpr }}%
          </el-descriptions-item>
          <el-descriptions-item label="加计后年化利率">
            {{ fmtNum(salesResult.annualRatePct) }}%
          </el-descriptions-item>
          <el-descriptions-item label="计息天数">{{ salesResult.days }} 天</el-descriptions-item>
          <el-descriptions-item label="代入算式">{{ salesResult.formula }}</el-descriptions-item>
          <el-descriptions-item label="逾期付款损失(元)">
            <span class="money-strong">{{ fmtMoney(salesResult.interest) }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="法律依据">{{ salesResult.legalBasis }}</el-descriptions-item>
        </el-descriptions>
        <div v-if="salesResult" class="stmt-actions">
          <el-button type="success" icon="el-icon-document" @click="genSalesStatement">生成举证说明书</el-button>
        </div>
        <p class="tip-note">注：违约行为发生在 2019-08-19 及之前的，适用央行贷款基准利率旧规则，本功能不支持。</p>
        </div>
        </div>
      </el-tab-pane>
    </el-tabs>
    </div>

    <div slot="footer" class="dialog-footer">
      <el-button @click="dialogVisible = false">关闭</el-button>
    </div>
  </el-dialog>
</template>

<script>
import {
  calcDoubleDebtInterest,
  getLprFourTimesCap,
  evaluatePrivateLendingRate,
  calcLprCapInterest,
  calcSalesContractOverdueInterest,
  buildDoubleDebtStatement,
  buildLprCapStatement,
  buildSalesOverdueStatement,
} from "../engine";

export default {
  name: "StatutoryCalcDialog",
  props: {
    visible: {
      type: Boolean,
      required: true,
    },
    lprArr: {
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
      activeTab: "double",
      // 三类专项共用口径，默认值与主页面标准计息保持一致
      options: { convention: "ACT/365", includeEndDate: true },
      doubleForm: { principal: null, startDate: "", endDate: "" },
      doubleResult: null,
      doubleError: "",
      capForm: {
        contractDate: "",
        agreedRate: null,
        principal: null,
        startDate: "",
        endDate: "",
      },
      capResult: { cap: null, evaluation: null, interest: null },
      capError: "",
      salesForm: {
        principal: null,
        breachDate: "",
        startDate: "",
        endDate: "",
        surcharge: 0.5,
      },
      salesResult: null,
      salesError: "",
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
    hasNum(v) {
      return v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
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
    calcOptions() {
      return { ...this.options };
    },
    calcDouble() {
      this.doubleError = "";
      this.doubleResult = null;
      const r = calcDoubleDebtInterest({
        principal: this.doubleForm.principal,
        startDate: this.doubleForm.startDate,
        endDate: this.doubleForm.endDate,
        options: this.calcOptions(),
      });
      if (!r.ok) {
        this.doubleError = r.message;
        return;
      }
      this.doubleResult = r;
    },
    calcCap() {
      this.capError = "";
      this.capResult = { cap: null, evaluation: null, interest: null };
      const { contractDate, agreedRate, principal, startDate, endDate } = this.capForm;

      const cap = getLprFourTimesCap(this.lprArr, contractDate);
      if (!cap.ok) {
        this.capError = cap.message;
        return;
      }
      this.capResult.cap = cap;

      if (this.hasNum(agreedRate)) {
        const ev = evaluatePrivateLendingRate({
          lprArr: this.lprArr,
          contractDate,
          agreedAnnualRatePct: agreedRate,
        });
        if (!ev.ok) {
          this.capError = ev.message;
          return;
        }
        this.capResult.evaluation = ev;
      }

      if (this.hasNum(principal) && startDate && endDate) {
        const ci = calcLprCapInterest({
          lprArr: this.lprArr,
          contractDate,
          principal,
          startDate,
          endDate,
          options: this.calcOptions(),
        });
        if (!ci.ok) {
          this.capError = ci.message;
          return;
        }
        this.capResult.interest = ci;
      }
    },
    calcSales() {
      this.salesError = "";
      this.salesResult = null;
      const r = calcSalesContractOverdueInterest({
        lprArr: this.lprArr,
        principal: this.salesForm.principal,
        breachDate: this.salesForm.breachDate,
        startDate: this.salesForm.startDate,
        endDate: this.salesForm.endDate,
        surcharge: this.salesForm.surcharge,
        options: this.calcOptions(),
      });
      if (!r.ok) {
        this.salesError = r.message;
        return;
      }
      this.salesResult = r;
    },
    // 构建统一文书模型并交由父组件打开预览弹窗（预览内可打印 / 导出 Word）
    emitStatement(built) {
      if (!built.ok) {
        this.$message.error(built.message || "生成举证说明书失败");
        return;
      }
      this.$emit("open-statement", built.statement);
    },
    genDoubleStatement() {
      this.emitStatement(buildDoubleDebtStatement({ result: this.doubleResult, meta: this.meta }));
    },
    genCapStatement() {
      this.emitStatement(
        buildLprCapStatement({
          cap: this.capResult.cap,
          evaluation: this.capResult.evaluation,
          interest: this.capResult.interest,
          meta: this.meta,
        })
      );
    },
    genSalesStatement() {
      this.emitStatement(buildSalesOverdueStatement({ result: this.salesResult, meta: this.meta }));
    },
  },
};
</script>

<style scoped>
.statutory-shell {
  display: flex;
  flex-direction: column;
  max-width: 1320px;
  min-height: 100%;
  margin: 0 auto;
}

/* 打通 el-tabs 内部高度链路（全程 flex 拉伸，不依赖百分比高度），使卡片等高填满 body */
.statutory-shell >>> .el-tabs {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.statutory-shell >>> .el-tabs__content {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.statutory-shell >>> .el-tab-pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.shared-options {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  padding: 14px 18px;
  margin-bottom: 16px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.shared-label {
  font-weight: 700;
  color: #1f2329;
}

.shared-switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: #4e5969;
}

/* 每个 tab：左录入 / 右结果，宽屏双栏，窄屏堆叠；stretch 使两卡等高填满 body */
.tab-grid {
  display: flex;
  gap: 22px;
  align-items: stretch;
  flex: 1 1 auto;
  min-height: 0;
}

.tab-form,
.tab-result {
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  padding: 20px 22px;
}

.tab-form {
  flex: 0 0 420px;
  max-width: 420px;
}

.tab-result {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 320px;
}

.calc-form {
  max-width: none;
}

.result-alert {
  margin: 0 0 16px;
}

.result-box {
  width: 100%;
  margin-bottom: 18px;
}

/* 窄屏 / 平板竖屏：左右分栏改为上下堆叠，解除固定高度链避免内容裁切 */
@media (max-width: 960px) {
  .statutory-shell >>> .el-tabs,
  .statutory-shell >>> .el-tabs__content,
  .statutory-shell >>> .el-tab-pane {
    flex: none;
    display: block;
    min-height: 0;
  }
  .tab-grid {
    flex: none;
    flex-direction: column;
  }
  .tab-form,
  .tab-result {
    flex: none;
    max-width: none;
    width: 100%;
  }
  .tab-result {
    min-height: auto;
  }
}

.money-strong {
  font-weight: 700;
  color: #c02a26;
  font-variant-numeric: tabular-nums;
}

.tip-note {
  color: #86909c;
  font-size: 12px;
  margin: 4px 0 0;
}

.stmt-actions {
  margin: 4px 0 14px;
}
</style>
