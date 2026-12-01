# LPR 违约金计算器

一个纯前端的 **LPR（贷款市场报价利率）违约金 / 逾期利息分段计算器**，适用于法院判决或合同中"按同期 LPR 计付逾期利息/违约金"的计算场景。无需后端，LPR 数据内置在 [lpr.json](src/assets/lpr.json) 中，支持静态部署到 GitHub Pages。

## 功能特性

- 输入**本金、利息起算日期、终止日期、LPR 倍率、期限品种（一年期 / 五年期）**即可计算
- 按区间内每次 LPR 调整**自动分段计息**，并将利率相同的相邻分段自动合并
- 表格展示每段起止日期、天数、适用利率与利息，并给出合计
- 一键**导出 Excel**（含表头、数据行与合计行）
- 完整的输入校验（本金/倍率为正、日期完整且起息日不晚于终止日）

单段利息计算公式（按年利率、一年 365 天的单利）：

```
利息 = 本金 × 计息天数 × LPR(%) × 倍率 / 365 / 100
```

## 技术栈

Vue 2.6 + Element UI 2.15 + dayjs + xlsx (SheetJS)，基于 Vue CLI 4 构建。

## 本地开发

```bash
npm install        # 安装依赖（也可用 yarn）
npm run serve      # 启动开发服务器，默认 http://localhost:8080
npm run build      # 生产构建，产物输出到 dist/
npm run lint       # 代码检查
```

## 页面使用方式

1. 填写本金、利息起算日期与终止日期
2. 填写 LPR 倍率（如判决要求"按 LPR 的 1.5 倍"则填 1.5），选择一年期或五年期 LPR
3. 点击**计算**，下方表格展示分段明细与合计
4. 点击**导出**下载 Excel 文件（需先完成一次计算）

## LPR 数据与自动更新

LPR 报价数据存放在 [src/assets/lpr.json](src/assets/lpr.json)（按报价日期倒序，字段为 `date` / `oneY` / `fiveY`），数据来源于东方财富公开接口。

- **手动更新**：执行 `npm run update:lpr`，脚本（[scripts/update-lpr.js](scripts/update-lpr.js)）会拉取最新报价、与本地数据比对后原子化重写文件；数据无变化时自动跳过，拉取或校验失败时不改动原文件。
- **自动更新**：GitHub Actions 工作流 [.github/workflows/update-lpr.yml](.github/workflows/update-lpr.yml) 在每月 **21–23 日（北京时间 10:00）** 定时运行（LPR 每月 20 日发布，遇节假日顺延），检测到数据变化时自动提交并重新部署；也可在仓库 Actions 页面手动触发。

## 部署

项目通过 [deploy.sh](deploy.sh) 将 `dist/` 强制推送到 `gh-pages` 分支实现 GitHub Pages 部署（生产环境 `publicPath` 为 `/damages/`）：

```bash
npm run deploy
```

## 目录结构

```
├── src/
│   ├── App.vue              # 主页面：表单、分段计算逻辑与结果表格
│   ├── assets/lpr.json      # LPR 历史报价数据
│   ├── utils/excel.js       # Excel 导入导出封装
│   └── main.js
├── scripts/update-lpr.js    # LPR 数据自动更新脚本
├── .github/workflows/       # 定时更新与部署的 CI 工作流
└── deploy.sh                # gh-pages 部署脚本
```
