<template>
  <el-dialog
    title="本地案件库"
    :visible.sync="dialogVisible"
    top="5vh"
    width="92%"
    custom-class="case-library-dialog"
    :close-on-click-modal="false"
    append-to-body
  >
    <div v-loading="loading" class="case-lib">
      <!-- 保存模式：把当前计息结果落为案件下的一个方案 -->
      <el-alert
        v-if="pending"
        type="info"
        :closable="false"
        show-icon
        title="将当前计息结果存入案件库：数据仅保存在本浏览器，不会上传"
      ></el-alert>
      <div v-if="pending" class="save-panel">
        <el-radio-group v-model="saveTarget" size="small">
          <el-radio label="new">新建案件</el-radio>
          <el-radio label="existing" :disabled="cases.length === 0">存入已有案件</el-radio>
        </el-radio-group>
        <el-input
          v-if="saveTarget === 'new'"
          v-model="newCaseName"
          placeholder="案件名称（可留空）"
          size="small"
          class="save-input"
        ></el-input>
        <el-select
          v-else
          v-model="selectedCaseId"
          placeholder="选择目标案件"
          size="small"
          class="save-input"
        >
          <el-option
            v-for="c in cases"
            :key="c.id"
            :label="c.name + (c.caseNo ? '（' + c.caseNo + '）' : '')"
            :value="c.id"
          ></el-option>
        </el-select>
        <el-input
          v-model="schemeName"
          placeholder="方案名称（可留空）"
          size="small"
          class="save-input"
        ></el-input>
        <el-button type="primary" size="small" @click="confirmSave">保存方案</el-button>
        <el-button size="small" @click="cancelSave">取消</el-button>
      </div>

      <!-- 视图一：案件列表 -->
      <div v-if="view === 'cases'">
        <div class="view-head">
          <span class="view-title">案件列表（{{ cases.length }}）</span>
          <el-button size="mini" icon="el-icon-refresh" @click="refresh">刷新</el-button>
        </div>
        <el-table
          key="cases-table"
          :data="cases"
          stripe
          style="width: 100%"
          empty-text="暂无案件，完成计算后可点「存入案件库」"
        >
          <el-table-column prop="name" label="案件名称" min-width="160"></el-table-column>
          <el-table-column label="案号" min-width="170">
            <template slot-scope="scope">{{ scope.row.caseNo || "—" }}</template>
          </el-table-column>
          <el-table-column label="当事人" min-width="180">
            <template slot-scope="scope">{{ parties(scope.row) }}</template>
          </el-table-column>
          <el-table-column label="方案数" width="80" align="center">
            <template slot-scope="scope">{{ scope.row.schemes.length }}</template>
          </el-table-column>
          <el-table-column label="更新时间" width="160">
            <template slot-scope="scope">{{ fmtTime(scope.row.updatedAt) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="210">
            <template slot-scope="scope">
              <el-button type="text" size="mini" @click="openDetail(scope.row)">打开</el-button>
              <el-button type="text" size="mini" @click="promptRenameCase(scope.row)">重命名</el-button>
              <el-button type="text" size="mini" class="danger-text" @click="confirmDeleteCase(scope.row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <!-- 视图二：案件详情（方案列表 + 多方案对比） -->
      <div v-else>
        <div class="view-head">
          <div>
            <el-button type="text" size="mini" @click="backToCases">← 返回案件列表</el-button>
            <span class="view-title">{{ activeCase ? activeCase.name : "" }}</span>
          </div>
          <span class="hint">勾选 2 个及以上方案即可对比</span>
        </div>
        <el-table
          key="schemes-table"
          :data="activeSchemes"
          stripe
          style="width: 100%"
          empty-text="该案件暂无方案"
          @selection-change="onSelectionChange"
        >
          <el-table-column type="selection" width="45"></el-table-column>
          <el-table-column prop="name" label="方案名称" min-width="130"></el-table-column>
          <el-table-column label="本金(元)" width="120">
            <template slot-scope="scope">{{ money(scope.row.summary.principal) }}</template>
          </el-table-column>
          <el-table-column prop="summary.totalDays" label="天数" width="80" align="center"></el-table-column>
          <el-table-column label="利息(元)" width="130">
            <template slot-scope="scope">{{ money(scope.row.summary.totalInterest) }}</template>
          </el-table-column>
          <el-table-column label="天数惯例" width="100">
            <template slot-scope="scope">{{ scope.row.form.options.convention }}</template>
          </el-table-column>
          <el-table-column label="倍率" width="70" align="center">
            <template slot-scope="scope">{{ scope.row.form.rate }}</template>
          </el-table-column>
          <el-table-column label="LPR 数据截止" width="130">
            <template slot-scope="scope">{{ lprLatest(scope.row) }}</template>
          </el-table-column>
          <el-table-column label="创建时间" width="150">
            <template slot-scope="scope">{{ fmtTime(scope.row.createdAt) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="190">
            <template slot-scope="scope">
              <el-button type="text" size="mini" @click="loadScheme(scope.row)">载入</el-button>
              <el-button type="text" size="mini" @click="promptRenameScheme(scope.row)">重命名</el-button>
              <el-button type="text" size="mini" class="danger-text" @click="confirmDeleteScheme(scope.row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>

        <div v-if="compareRows.length >= 2" class="compare-block">
          <div class="view-title">
            多方案对比（基准：{{ compareBaselineName }}）
          </div>
          <el-table :data="compareRows" stripe size="small" style="width: 100%">
            <el-table-column label="方案" min-width="180">
              <template slot-scope="scope">
                <span>{{ scope.row.name }}</span>
                <el-tag v-if="scope.row.isBaseline" size="mini" type="info" class="tag-gap">基准</el-tag>
                <el-tag v-if="scope.row.isMaxInterest" size="mini" type="danger" class="tag-gap">利息最高</el-tag>
                <el-tag v-if="scope.row.isMinInterest" size="mini" type="success" class="tag-gap">利息最低</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="本金(元)" width="130">
              <template slot-scope="scope">{{ money(scope.row.principal) }}</template>
            </el-table-column>
            <el-table-column label="天数（相对差）" width="140">
              <template slot-scope="scope">
                {{ scope.row.totalDays }}（{{ signed(scope.row.daysDiff) }}）
              </template>
            </el-table-column>
            <el-table-column label="利息(元)" width="140">
              <template slot-scope="scope">{{ money(scope.row.totalInterest) }}</template>
            </el-table-column>
            <el-table-column label="相对基准利息差(元)" width="170">
              <template slot-scope="scope">
                <span :class="diffClass(scope.row.interestDiff)">
                  {{ signedMoney(scope.row.interestDiff, scope.row.interestDiffText) }}
                </span>
              </template>
            </el-table-column>
            <el-table-column prop="segmentCount" label="分段数" width="90" align="center"></el-table-column>
          </el-table>
        </div>
      </div>
    </div>
    <div slot="footer">
      <el-button @click="dialogVisible = false">关闭</el-button>
    </div>
  </el-dialog>
</template>

<script>
import Dayjs from "dayjs";
import {
  createCase,
  createScheme,
  addScheme,
  removeScheme,
  renameCase,
  renameScheme,
  compareSchemes,
  formatMoney,
} from "../engine";
import { listCases, getCase, putCase, deleteCase } from "../utils/caseStore";

export default {
  name: "CaseLibraryDialog",
  props: {
    visible: {
      type: Boolean,
      required: true,
    },
    // 待保存负载 { form, result, dataVersion, caseMeta }；null 表示纯浏览模式
    pending: {
      type: Object,
      default: null,
    },
  },
  data() {
    return {
      loading: false,
      cases: [],
      view: "cases",
      activeCaseId: null,
      selectedSchemes: [],
      saveTarget: "new",
      newCaseName: "",
      selectedCaseId: "",
      schemeName: "",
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
    activeCase() {
      return this.cases.find((c) => c.id === this.activeCaseId) || null;
    },
    activeSchemes() {
      return this.activeCase ? this.activeCase.schemes : [];
    },
    compareResult() {
      return compareSchemes(this.selectedSchemes);
    },
    compareRows() {
      return this.compareResult.rows;
    },
    compareBaselineName() {
      const base = this.selectedSchemes.find((s) => s.id === this.compareResult.baseline);
      return base ? base.name : "";
    },
  },
  watch: {
    visible(val) {
      if (val) this.onOpen();
    },
  },
  methods: {
    // 安全上下文（localhost/https）下优先用原生 UUID，兜底时间戳随机串
    uuid() {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
      }
      return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    },
    fmtTime(ts) {
      return ts ? Dayjs(ts).format("YYYY-MM-DD HH:mm") : "—";
    },
    money(value) {
      return formatMoney(value);
    },
    parties(row) {
      const text = [row.claimant, row.respondent].filter(Boolean).join(" 诉 ");
      return text || "—";
    },
    lprLatest(scheme) {
      return (scheme.dataVersion && scheme.dataVersion.lpr && scheme.dataVersion.lpr.latestDate) || "—";
    },
    signed(num) {
      return num > 0 ? `+${num}` : `${num}`;
    },
    signedMoney(diff, text) {
      if (diff === 0) return "0.00";
      return diff > 0 ? `+${text}` : `${text}`;
    },
    diffClass(diff) {
      if (diff > 0) return "diff-up";
      if (diff < 0) return "diff-down";
      return "";
    },

    async onOpen() {
      this.view = "cases";
      this.activeCaseId = null;
      this.selectedSchemes = [];
      await this.refresh();
      if (this.pending) this.initSaveForm();
    },
    initSaveForm() {
      this.saveTarget = "new";
      this.newCaseName = (this.pending.caseMeta && this.pending.caseMeta.caseNo) || "";
      this.selectedCaseId = this.cases.length ? this.cases[0].id : "";
      this.schemeName = "";
    },
    async refresh() {
      this.loading = true;
      try {
        this.cases = await listCases();
      } catch (err) {
        this.$message.error(err.message);
        this.cases = [];
      } finally {
        this.loading = false;
      }
    },

    async confirmSave() {
      if (!this.pending) return;
      try {
        const now = Date.now();
        let caseRecord;
        if (this.saveTarget === "new") {
          caseRecord = createCase(
            { name: this.newCaseName.trim(), caseMeta: this.pending.caseMeta },
            { id: this.uuid(), now }
          );
        } else {
          if (!this.selectedCaseId) {
            this.$message.warning("请选择目标案件");
            return;
          }
          caseRecord = await getCase(this.selectedCaseId);
          if (!caseRecord) {
            this.$message.error("目标案件不存在，列表可能已过期");
            await this.refresh();
            return;
          }
        }
        const scheme = createScheme(
          {
            name: this.schemeName.trim() || `方案 ${caseRecord.schemes.length + 1}`,
            form: this.pending.form,
            result: this.pending.result,
            dataVersion: this.pending.dataVersion,
          },
          { id: this.uuid(), now }
        );
        await putCase(addScheme(caseRecord, scheme, now));
        this.$message.success("已存入本地案件库");
        this.$emit("save-completed");
        await this.refresh();
        this.activeCaseId = caseRecord.id;
        this.view = "detail";
      } catch (err) {
        this.$message.error(err.message);
      }
    },
    cancelSave() {
      this.$emit("cancel-save");
      this.dialogVisible = false;
    },

    openDetail(row) {
      this.activeCaseId = row.id;
      this.selectedSchemes = [];
      this.view = "detail";
    },
    backToCases() {
      this.view = "cases";
      this.activeCaseId = null;
      this.selectedSchemes = [];
    },
    onSelectionChange(rows) {
      this.selectedSchemes = rows;
    },

    async promptRenameCase(row) {
      try {
        const { value } = await this.$prompt("请输入新的案件名称", "重命名案件", {
          inputValue: row.name,
          confirmButtonText: "确定",
          cancelButtonText: "取消",
        });
        await putCase(renameCase(row, value, Date.now()));
        this.$message.success("已更新案件名称");
        await this.refresh();
      } catch (err) {
        // 用户取消时 $prompt reject，无需提示
        if (err !== "cancel" && err && err.message) this.$message.error(err.message);
      }
    },
    confirmDeleteCase(row) {
      this.$confirm(`确认删除案件「${row.name}」及其全部方案？删除后不可恢复。`, "删除案件", {
        type: "warning",
        confirmButtonText: "删除",
        cancelButtonText: "取消",
      })
        .then(async () => {
          await deleteCase(row.id);
          this.$message.success("案件已删除");
          if (this.activeCaseId === row.id) this.backToCases();
          await this.refresh();
        })
        .catch(() => {});
    },

    async promptRenameScheme(scheme) {
      try {
        const { value } = await this.$prompt("请输入新的方案名称", "重命名方案", {
          inputValue: scheme.name,
          confirmButtonText: "确定",
          cancelButtonText: "取消",
        });
        const updated = renameScheme(this.activeCase, scheme.id, value, Date.now());
        await putCase(updated);
        this.$message.success("已更新方案名称");
        await this.refresh();
      } catch (err) {
        if (err !== "cancel" && err && err.message) this.$message.error(err.message);
      }
    },
    confirmDeleteScheme(scheme) {
      this.$confirm(`确认删除方案「${scheme.name}」？删除后不可恢复。`, "删除方案", {
        type: "warning",
        confirmButtonText: "删除",
        cancelButtonText: "取消",
      })
        .then(async () => {
          const updated = removeScheme(this.activeCase, scheme.id, Date.now());
          await putCase(updated);
          this.selectedSchemes = [];
          this.$message.success("方案已删除");
          await this.refresh();
        })
        .catch(() => {});
    },

    loadScheme(scheme) {
      this.$emit("load-scheme", scheme);
      this.dialogVisible = false;
    },
  },
};
</script>

<style scoped>
.case-lib .save-panel {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin: 12px 0 16px;
  padding: 12px;
  background: #f5f7fa;
  border-radius: 6px;
}
.case-lib .save-input {
  width: 200px;
}
.case-lib .view-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 12px 0;
}
.case-lib .view-title {
  font-weight: 600;
  color: #303133;
}
.case-lib .hint {
  font-size: 12px;
  color: #909399;
}
.case-lib .danger-text {
  color: #f56c6c;
}
.case-lib .compare-block {
  margin-top: 20px;
}
.case-lib .tag-gap {
  margin-left: 6px;
}
.case-lib .diff-up {
  color: #f56c6c;
  font-weight: 600;
}
.case-lib .diff-down {
  color: #67c23a;
  font-weight: 600;
}
</style>
