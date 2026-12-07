<template>
  <el-dialog
    title="批量计息（Excel）"
    :visible.sync="dialogVisible"
    top="5vh"
    width="92%"
    custom-class="batch-calc-dialog"
    :close-on-click-modal="false"
    append-to-body
  >
    <div class="batch-calc">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="批量导入仅在本浏览器解析与计算，数据不会上传；口径固定为 ACT/365 + 含截止日 + 单利"
      ></el-alert>

      <div class="toolbar">
        <el-button size="small" icon="el-icon-download" @click="onDownloadTemplate">下载模板</el-button>
        <el-button size="small" type="primary" icon="el-icon-upload2" @click="triggerFile">选择 Excel 导入</el-button>
        <el-button
          size="small"
          type="success"
          icon="el-icon-cpu"
          :disabled="computing || batchRows.length === 0"
          @click="runBatch"
        >开始批量计算</el-button>
        <el-button
          size="small"
          icon="el-icon-document"
          :disabled="computing || successCount === 0"
          @click="exportSummary"
        >导出汇总</el-button>
        <input
          ref="fileInput"
          type="file"
          accept=".xlsx,.xls,.csv"
          class="hidden-file"
          @change="onFileChange"
        >
        <span class="file-name">{{ fileName || "尚未选择文件" }}</span>
      </div>

      <div v-if="totalCount > 0" class="progress-block">
        <el-progress :percentage="percentage" :status="computing ? undefined : 'success'"></el-progress>
        <span class="progress-text">
          已处理 {{ processed }} / {{ totalCount }} 条 ·
          成功 <b class="ok-text">{{ successCount }}</b> ·
          失败 <b class="fail-text">{{ failCount }}</b>
        </span>
      </div>

      <el-table
        :data="results"
        stripe
        height="46vh"
        style="width: 100%; margin-top: 12px"
        empty-text="导入 Excel 并开始计算后，此处展示每案结果与失败原因"
      >
        <el-table-column prop="rowNo" label="行号" width="70" align="center"></el-table-column>
        <el-table-column label="案件标识" min-width="150">
          <template slot-scope="scope">{{ scope.row.caseLabel || "—" }}</template>
        </el-table-column>
        <el-table-column label="本金(元)" min-width="110">
          <template slot-scope="scope">{{ scope.row.input.total }}</template>
        </el-table-column>
        <el-table-column prop="input.startDate" label="起息日" min-width="110"></el-table-column>
        <el-table-column prop="input.endDate" label="截止日" min-width="110"></el-table-column>
        <el-table-column prop="input.rate" label="倍率" width="70" align="center"></el-table-column>
        <el-table-column label="期限" width="80" align="center">
          <template slot-scope="scope">{{ termText(scope.row) }}</template>
        </el-table-column>
        <el-table-column prop="totalDays" label="总天数" width="80" align="center"></el-table-column>
        <el-table-column label="总利息(元)" min-width="120">
          <template slot-scope="scope">
            <span v-if="scope.row.ok">{{ money(scope.row.totalInterest) }}</span>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column prop="segmentCount" label="分段数" width="80" align="center"></el-table-column>
        <el-table-column label="状态" width="90" align="center">
          <template slot-scope="scope">
            <el-tag :type="scope.row.ok ? 'success' : 'danger'" size="mini">
              {{ scope.row.ok ? "成功" : "失败" }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="失败原因" min-width="200">
          <template slot-scope="scope">
            <span class="reason-text">{{ scope.row.ok ? "" : scope.row.message }}</span>
          </template>
        </el-table-column>
      </el-table>
    </div>
    <div slot="footer">
      <el-button @click="dialogVisible = false">关闭</el-button>
    </div>
  </el-dialog>
</template>

<script>
import {
  parseBatchAoa,
  computeBatchItem,
  buildBatchSummary,
  normalizeTermType,
  termLabelOf,
  formatMoney,
} from "../engine";
import {
  readBatchFile,
  downloadBatchTemplate,
  downloadBatchSummary,
} from "../utils/batchExcel";

const CHUNK_SIZE = 50;

export default {
  name: "BatchCalcDialog",
  props: {
    visible: {
      type: Boolean,
      required: true,
    },
    lprArr: {
      type: Array,
      required: true,
    },
    benchmarkArr: {
      type: Array,
      default: () => [],
    },
  },
  data() {
    return {
      fileName: "",
      batchRows: [],
      results: [],
      processed: 0,
      computing: false,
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
    totalCount() {
      return this.batchRows.length;
    },
    successCount() {
      return this.results.filter((r) => r.ok).length;
    },
    failCount() {
      return this.results.filter((r) => !r.ok).length;
    },
    percentage() {
      if (this.totalCount === 0) return 0;
      return Math.min(100, Math.round((this.processed / this.totalCount) * 100));
    },
  },
  watch: {
    visible(val) {
      if (val) this.reset();
    },
  },
  methods: {
    money(value) {
      return formatMoney(value);
    },
    termText(row) {
      const term = normalizeTermType(row.input.lprY);
      return term.ok ? termLabelOf(term.value) : row.input.lprY;
    },
    reset() {
      this.fileName = "";
      this.batchRows = [];
      this.results = [];
      this.processed = 0;
      this.computing = false;
      if (this.$refs.fileInput) this.$refs.fileInput.value = "";
    },
    yieldToUi() {
      return new Promise((resolve) => setTimeout(resolve, 0));
    },
    onDownloadTemplate() {
      downloadBatchTemplate();
    },
    triggerFile() {
      this.$refs.fileInput.click();
    },
    async onFileChange(event) {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      try {
        const aoa = await readBatchFile(file);
        const { rows, error } = parseBatchAoa(aoa);
        if (error) {
          this.$message.error(error);
          this.fileName = "";
          this.batchRows = [];
          this.results = [];
          return;
        }
        if (rows.length === 0) {
          this.$message.warning("模板内没有可计算的数据行");
          return;
        }
        this.fileName = file.name;
        this.batchRows = rows;
        this.results = [];
        this.processed = 0;
        this.$message.success(`已解析 ${rows.length} 条数据，可开始批量计算`);
      } catch (err) {
        this.$message.error(err.message || "文件读取失败");
      } finally {
        event.target.value = "";
      }
    },
    async runBatch() {
      if (this.computing || this.batchRows.length === 0) return;
      this.computing = true;
      this.results = [];
      this.processed = 0;
      try {
        for (let i = 0; i < this.batchRows.length; i += CHUNK_SIZE) {
          const slice = this.batchRows.slice(i, i + CHUNK_SIZE);
          const part = slice.map((row) =>
            computeBatchItem({
              row,
              lprArr: this.lprArr,
              benchmarkArr: this.benchmarkArr,
            })
          );
          this.results = this.results.concat(part);
          this.processed = Math.min(i + CHUNK_SIZE, this.batchRows.length);
          // 每块让出一次主线程，刷新进度，避免大批量计算卡死页面
          await this.yieldToUi();
        }
        this.$message.success(
          `批量计算完成：成功 ${this.successCount} 条，失败 ${this.failCount} 条`
        );
      } finally {
        this.computing = false;
      }
    },
    exportSummary() {
      if (this.successCount === 0) {
        this.$message.warning("暂无成功结果可导出");
        return;
      }
      const stamp = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      const name = `批量计息汇总_${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(
        stamp.getDate()
      )}`;
      downloadBatchSummary(buildBatchSummary(this.results), name);
    },
  },
};
</script>

<style scoped>
.batch-calc .toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin: 14px 0;
}
.batch-calc .hidden-file {
  display: none;
}
.batch-calc .file-name {
  font-size: 12px;
  color: #909399;
}
.batch-calc .progress-block {
  margin-top: 8px;
}
.batch-calc .progress-text {
  font-size: 12px;
  color: #606266;
  margin-left: 4px;
}
.batch-calc .ok-text {
  color: #67c23a;
}
.batch-calc .fail-text {
  color: #f56c6c;
}
.batch-calc .reason-text {
  color: #f56c6c;
  font-size: 12px;
}
</style>
