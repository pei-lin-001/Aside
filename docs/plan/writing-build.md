# 写作编辑器：并行开工说明（2026-11-30）

## 共同规则（5 个 worker 同时在同一棵工作树里做，各管各的目录）

背景：旁问（Electron + React 19 + zustand + electron-vite）要做一个结构化写作编辑器，用户 12-16 前要用它写开题报告（12-30 交）。方案在 `docs/plan/writing.md`（必读第二～六节）。一天的选型试做在 `experiments/editor-spike/`（README、源码、测试都可以照搬，那是你们移植的起点；试做目录本身不要改）。

**冻结的接口（改动必须先 ask_lead，我会同步给其他人）：**
- `src/shared/writing/schema/{schema,json,numbering}.ts` —— 文档结构合同（从试做原样移来）。
- `src/shared/writing/citations/index.ts` —— `formatCitations` / `FormattedCitation` / `anchorName` / `bibKey` 的签名（函数体是占位，由 cite 重写）。
- `src/main/writing/export/types.ts` —— `Exporter` / `ExportInput` / `ExportOutput`。
- `src/renderer/src/writing/editor/api.ts` —— `createWritingEditor` 的选项与句柄。
- 样例：`tests/fixtures/writing/{zh-proposal,en-paper,stress,long}.json` + `references-{zh,en}.json` + `assets/`。

**谁管哪里（只改自己的路径；需要别人的文件动，ask_lead）：**
- **main**：`src/renderer/src/writing/editor/**`、`src/renderer/src/icons/icons.ts`、`docs/plan/icons.md`、`tests/writing/editor*.test.mjs`
- **cite**：`src/shared/writing/**`（schema 与 citations）、`tests/writing/{schema,numbering,contract,citations,import}*.test.mjs`
- **word**：`src/main/writing/export/plan.ts`、`src/main/writing/export/word/**`、`tests/writing/{plan,word}*.test.mjs`
- **typst**：`src/main/writing/export/typst/**`、`src/main/writing/export/text/**`、`resources/fonts/**`、`electron-builder.yml`、`tests/writing/{typst,latex,markdown}*.test.mjs`
- **shell**：其余一切接入：`src/main/writing/{store,ipc}.ts`、`src/main/writing/export/index.ts`、`src/main/index.ts`、`src/preload/index.ts`、`src/shared/types.ts`、`src/renderer/src/writing/*.tsx|ts`（editor/ 子目录除外）、`src/renderer/src/store/**`、`Rail.tsx`、`App.tsx`、`styles.css`、`e2e/writing*.e2e.mjs`、`docs/interaction.md`、`docs/ui-assets.md`

**硬性规定：**
- 绝不运行 `pnpm install/add/remove`（沙箱没网，会删掉 Electron 二进制）。需要新依赖就 ask_lead，我来装。
- 不用 git 的 stash/checkout/reset/commit；不碰 `~/Library/Application Support/study-chat`（用户真实数据）；不跑 `tests/seed.mjs`；不发真实模型请求。
- 代码注释用英文，界面文字用中文；**界面上不写解释性的句子**，只有标签、数据、状态、错误。
- 视觉沿用 `docs/plan/design-system.md`（松烟配色、纸面层次 sheet depth、同心圆角）和 `docs/plan/motion.md`；交互规则对照 `docs/interaction.md`（浮层、Esc、焦点、「中途发生什么」）。
- 长命令放后台加等待：`(cmd > /tmp/x.log 2>&1 &); sleep N`；macOS 没有 `timeout`，用 `perl -e 'alarm 300; exec @ARGV' cmd`。
- 端到端测试用自己的输出目录：`ASIDE_E2E_OUT=out-e2e-<你的名字>`。
- 验收：`pnpm -s typecheck` 干净；`node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "tests/**/*.test.mjs"` 全过（如果失败来自别人的文件，报告里写明，不要去改）。
- 做完写报告：改了什么、测试数字、截图看了什么、没做的与不确定的。
