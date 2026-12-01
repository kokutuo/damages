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
        <el-form-item label="lpr倍率">
          <el-input v-model="formData.rate" type="number"></el-input>
        </el-form-item>
        <el-form-item label="lpr">
          <el-select v-model="formData.lprY" placeholder="请选择活动区域">
            <el-option label="一年期" value="oneY"></el-option>
            <el-option label="五年期" value="fiveY"></el-option>
          </el-select>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="onSubmit">计算</el-button>
          <el-button type="primary" @click="exportExcel">导出</el-button>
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
        <el-table-column prop="lpr" label="LPR（%）" min-width="100"> </el-table-column>
        <el-table-column prop="interest" label="利息" :formatter="intFt">
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script>
/* eslint-disable */
import Excel from "./utils/excel";
import Dayjs from "dayjs";

export default {
  name: "App",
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
      },
      tableData: [],
    };
  },
  mounted() {
    this.lprArr = require("./assets/lpr.json");
    var isSameOrBefore = require("dayjs/plugin/isSameOrBefore");
    Dayjs.extend(isSameOrBefore);
    var isSameOrAfter = require("dayjs/plugin/isSameOrAfter");
    Dayjs.extend(isSameOrAfter);
  },
  methods: {
    onSubmit() {
      if (!this.validateForm()) return;

      let res = [];
      // 区间内的报价：起息日（不含）之后、截止日（含）之前发生调整的 LPR
      let withinRange = this.lprArr.filter((item) => {
        return (
          Dayjs(item.date).isSameOrBefore(Dayjs(this.formData.endDate)) &&
          Dayjs(item.date).isAfter(Dayjs(this.formData.startDate))
        );
      });
      // 起息日当天适用的报价：起息日之前（含当天）最近的一次 LPR
      let initialLpr = this.lprArr.find((item) => {
        return Dayjs(item.date).isSameOrBefore(Dayjs(this.formData.startDate));
      });

      if (!initialLpr) {
        this.$message.error({
          message: "起息日早于 LPR 数据的最早记录，无法计算",
          duration: 2000,
        });
        this.tableData = [];
        return;
      }

      // lprArr 按日期倒序，initialLpr 早于区间内报价，追加在末尾后仍为倒序
      let validLpr = [...withinRange, initialLpr];
      for (let i = validLpr.length - 1; i >= 0; i--) {
        const element = validLpr[i];

        let days = 0, //间隔天数
          start = "", // 起算日期
          end = "", //截至日期
          lpr = "", //lpr
          interest = ""; //利息

        if (validLpr.length === 1) {
          // 整个区间只有一条适用报价，全程按该利率计算（含截止日当天）
          days = this.diff(this.formData.endDate, this.formData.startDate) + 1;
          start = this.formData.startDate;
          end = this.formData.endDate;
        } else if (i === validLpr.length - 1) {
          days = this.diff(validLpr[i - 1].date, this.formData.startDate);
          start = this.formData.startDate;
          end = Dayjs(validLpr[i - 1].date)
            .subtract(1, "day")
            .format("YYYY-MM-DD");
        } else if (i === 0) {
          days = this.diff(this.formData.endDate, element.date) + 1;
          start = element.date;
          end = this.formData.endDate;
        } else {
          days = this.diff(validLpr[i - 1].date, element.date);
          start = element.date;
          end = Dayjs(validLpr[i - 1].date)
            .subtract(1, "day")
            .format("YYYY-MM-DD");
        }

        lpr = element[this.formData.lprY];

        interest =
          (Number(this.formData.total) *
            Number(days) *
            Number(lpr) *
            Number(this.formData.rate)) /
          365 /
          100;

        res.push({
          total: this.formData.total,
          start,
          end,
          days,
          lpr,
          interest,
        });
      }
      console.log(
        "🚀 ~ file: App.vue:86 ~ onSubmit ~ res:",
        JSON.stringify(res)
      );
      this.tableData = this.mergeLPR(res);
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

    validateForm() {
      const { total, startDate, endDate, rate } = this.formData;
      if (total === null || total === "" || Number(total) <= 0) {
        this.$message.warning({ message: "请输入正确的本金", duration: 1500 });
        return false;
      }
      if (!startDate || !endDate) {
        this.$message.warning({
          message: "请选择利息起算日期和终止日期",
          duration: 1500,
        });
        return false;
      }
      if (Dayjs(startDate).isAfter(Dayjs(endDate))) {
        this.$message.warning({
          message: "利息起算日期不能晚于终止日期",
          duration: 1500,
        });
        return false;
      }
      if (rate === null || rate === "" || Number(rate) <= 0) {
        this.$message.warning({
          message: "请输入正确的 lpr 倍率",
          duration: 1500,
        });
        return false;
      }
      return true;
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

    round(x, pre = 2) {
      // 注意：^ 是按位异或而非乘方，必须使用 Math.pow 计算 10 的 pre 次方
      const factor = Math.pow(10, pre);
      return (Math.round(x * factor) / factor).toFixed(pre);
    },

    diff(date1, date2) {
      return Dayjs(date1).diff(date2, "day");
    },

    mergeLPR(arr) {
      if (arr.length === 0) return arr;

      let result = [arr[0]];
      for (let i = 1; i < arr.length; i++) {
        if (arr[i].lpr === result[result.length - 1].lpr) {
          result[result.length - 1].end = arr[i].end;
          result[result.length - 1].days += arr[i].days;
          result[result.length - 1].interest += arr[i].interest;
        } else {
          result.push(arr[i]);
        }
      }
      return result;
    },
    intFt(row) {
      return this.round(row.interest, 3);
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
