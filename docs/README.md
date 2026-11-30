# 文档

面向使用者的说明在仓库根目录的 [`README.md`](../README.md)。这里放开发时需要保持一致的东西。

- [`vision.md`](vision.md) — 产品方向：定位、准入规则、布局和路线。加功能之前先读。
- [`model.md`](model.md) — 领域模型：术语、归属、生命周期、旧数据迁移。
- [`ui-assets.md`](ui-assets.md) — 界面资产总表：配色、字体、图标、动效、形状变量、共用组件、样张；改界面资产时同一轮更新。
- [`plan/design-system.md`](plan/design-system.md) — 平台化的设计体系（规划中）：对齐 Apple、借用资源、统一机制、待定方向。
- [`plan/platform.md`](plan/platform.md) — 平台化方向：课题空间、自托管架构与阶段路线。
- [`plan/`](plan/) — 每个阶段开工前的技术设计；第一阶段见 [`stage-1-documents.md`](plan/stage-1-documents.md)。
- [`design.md`](design.md) — 设计语言：原则、纸 · 墨 · 朱、字体、形状、组件和文案。改界面之前先读。
- [`interaction.md`](interaction.md) — 交互规则：浮层契约、Esc 归属、选区按钮、进行中的事情属于谁、中途发生什么。
- [`architecture.md`](architecture.md) — 结构、主对话与分支、上下文预算、提示词、供应商与协议、能力缓存、项目工具、用量与缓存。
- [`figures.md`](figures.md) — 图示系统：围栏、DOM 与作用域、色调与零件、运行时、widget、安全。
- [`engineering.md`](engineering.md) — 工程约定：仓库结构与依赖方向、语言与注释、样式与构件、状态、依赖准入、命名、报错与日志、检查。
- [`api.md`](api.md) — 接口约定：一份定义两种传输、HTTP、错误信封、事件流、长任务、版本、鉴权。
- [`data.md`](data.md) — 数据约定：今天的数据文件与附件库、SQLite 与内容寻址、迁移、备份、导出、删除语义。
- [`security.md`](security.md) — 安全：单用户的边界、秘密与令牌、传输、执行批准、审计。
- [`testing.md`](testing.md) — 测试：单测与场景的分工、怎么写、怎么算通过。
- [`process.md`](process.md) — 工作流程：任务怎么写、改动怎么提交与审。
- [`development.md`](development.md) — 跑起来、打包、测试、数据位置、仓库约定。
- [`tradeoffs.md`](tradeoffs.md) — 已知取舍和有意不做的东西。

只改文档时也要跑 `pnpm -s typecheck` 和 `pnpm -s test`；它们保护的是代码，不是文档。
