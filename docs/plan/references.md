# 参考文献：自动补全、手动编辑、引用页码

开题报告要交 GB/T 7714—2015 的参考文献表。现在从论文库引用的条目只有作者、题名、年，
打印成「张三. 标题[J]. 2023.」；也没有界面能补期刊、卷期、页码或给引用加页码。
这一轮补齐：自动补全、文献编辑浮层、引用页码浮层、缺字段提示。

纯函数在 `src/shared/writing/citations/`（含单测），网络在主进程
`src/main/writing/references/`，两个浮层在 `src/renderer/src/writing/references/`，样式进
`styles.css`（`index.ts`、`api.ts`、`editor.css` 不动，归 perf）。

## 一、参考文献列表里的「缺」

- `bibliography.ts` 的 `buildBibliography(citation, references)`：每条按 `missingFields`
  算出缺的中文名；`renderBibliography` 在条目文字后画一个 `.we-bib-missing` 标签：
  `缺 期刊 · 页码`。只列字段名，不写句子；只在编辑器里出现，导出不带。整条可悬停
  （`--fill-hover`，`--r-sm`）、可点击，`data-id` 写文献 id，`Tab` 可到，Enter / Space 等同点击。
- 缺什么（作者、题名永远算）：
  - J：期刊、年、卷期（卷和期都没有才算缺）、页码
  - C：会议录、年、页码
  - D：学校、年
  - M：出版者、出版地、年
  - EB：URL；R：出版者、年；其他：年

## 二、文献编辑浮层 ReferenceSheet

从列表条目长出，锚点是被点的条目。`Presence kind="pop"`，`--paper-raise`、
`--shadow-pop`、`--r-md`、`--origin-x/y` 指回条目；`position: fixed`，用
`floating.ts` 的 `computePlacement`（下方优先、贴边收回、超高时内部滚动）。
宽 `min(420px, 100vw - 24px)`，高不超过窗口，内容超出时字段区自己滚。

```
┌──────────────────────────────────────────────┐
│ DOI [10.1000/xxxx        ] [查找] [按标题查找] │
│ 候选：题名 / 期刊 · 年（至多 5 行，选中后收起） │
│ （错误一行，--danger）                         │
│ 类型   [期刊论文 J ▾]                          │
│ 作者   [一行一个……]                            │
│ 题名   [……………………]                            │
│ 期刊   [……………………]                            │
│ 出版地 [……………………]  （仅 专著 / 学位论文）      │
│ 年 [2024]  卷 [12]  期 [3]  页码 [23-31]       │
│ URL    […………………………………………]          │
│ ──────────────────────────────────────────── │
│ [1] 王磊. 标题[J]. 期刊, 2024, 12(3): 23-31.   │
│                          [取消]  [完成]        │
└──────────────────────────────────────────────┘
```

- 标签列右对齐、`--ink-3`；输入沿用 ui-polish 的规则（见 `.rewrite-input`）：
  静止 1px `--hair` 线，聚焦把线换成 `--accent`，无 outline、无内阴影。
  标签只做名词：`类型 作者 题名 期刊 会议录 出版者 学校 出版地 年 卷 期 页码 URL`。
  标签随类型变：J→期刊，C→会议录，D→学校，M/R/Z→出版者，EB→网站。
- DOI 只出现一次，就是顶行那个字段；字段区里没有第二个。类型用现有 `Select`：
  `期刊论文 J`、`会议论文 C`、`学位论文 D`、`专著 M`、`报告 R`、`网页 EB`、`其他 Z`。
  出版地只在 M / D 显示。
- 底部预览实时调用 `formatReference` 画草稿（和导出同一条 GB/T 规则），一行、可换行；
  按钮 `取消`（btn-secondary）、`完成`（btn-primary），Esc = 取消，⌘Enter = 完成。
- 查找：
  - DOI 有值时 `查找`；DOI 为空时多一个 `按标题查找`（题名 + 第一作者 + 年，Crossref，读 20 条本排序给 5 条）。
  - 查找中按钮换成转圈 + `查找中`，可再点取消上一个。
  - 结果覆盖字段；被改动的字段用 `--accent-wash` 起亮、1.2s 淡掉（CSS 动画，
    减少动效时直接显示 1.2s 后消失）。
  - Crossref 候选行出现在顶行正下方（错误行也在这一块），`题名` / `期刊 · 年`，
    点一行即采用并收起。空候选显示 `—`。
  - 错误一行用 `describeError` 的 text，字段不动。
- 关闭时：取消这次查找；草稿丢弃；有改动过的条目记一笔，之后这条的自动补全结果作废。
- 浮层里的 `Select` 是 popover；ReferenceSheet 自己按 `modal` 登记（视觉仍是 pop），
  这样类型菜单打开时不会把浮层关掉，Esc 先收菜单再收浮层。

## 三、引用页码浮层 CitationSheet

点正文里的引用标打开，锚点是那个 `[1]` 的盒子；`Presence kind="pop"`、`--r-sm`。

```
┌─────────────────────────────┐
│ 页码 [23        ]           │
│ [1] 王磊. 标题[J]. 期刊, …   │
│              [编辑文献]      │
└─────────────────────────────┘
```

- Enter 保存（空 = 去掉页码），Esc 关闭；点击外面关闭。
- 保存走 `editor.setCitationLocator(pos, locator)`：一条普通事务，⌘Z 可撤销。
- 一行打印文本截断（`--ink-3`、`--fs-2xs`）；`编辑文献`（btn-quiet）关掉本浮层，
  在参考文献列表里滚到该条并打开 ReferenceSheet。

## 四、自动补全

- `ReferencePicker` 里点论文库的行：先立刻插入引用（`paperToReference`，不等网络）。
- 后台 `window.api.writing.fillReference({ requestId, paperId })`：主进程读
  `library/<paperId>/paper.json`，拼正文前 ~5000 字（题名、摘要、段落、标题，
  跳过参考文献表），`findDoi` 找 DOI；找到就 `GET https://doi.org/<doi>`
  （`Accept: application/vnd.citationstyles.csl+json`，10s），`fromCsl` 归一。
- 回来时 `fillMissingReference(当前条目, 元数据)`：只补空字段、保留 id，手写过的字段不动，再
  `editor.updateReference` 写回；失败、没 DOI 都静默，列表里的「缺」标签自然会显示。
- 作废条件：查找期间这条被 ReferenceSheet 改过；条目已不在正文；已有更新的一次查找。
- 网络不读用户信息，User-Agent `Aside/<版本>`；`ASIDE_E2E=1` 时 `ASIDE_DOI_BASE` / `ASIDE_CROSSREF_BASE` 指向 `e2e/fakeDoi.mjs`。
- Crossref 读 `rows=20`，`rank.ts` 排序后给 5 条：题名完全相同 > 包含，年份相等加分，有刊名加分，
  期刊/会议/专著/预印本加分，勘误扣分，第一作者吻合加分。
- 打印规则（真实冒烟后修正）：DOI 解析地址（doi.org / dx.doi.org）不存不印，没有 URL 就不加 `/OL`；
  DOI 保持注册商给的大小写，只有 `doiKey` 比较时小写；预印本（DOI 前缀 `10.48550`、venues 含 arXiv /
  bioRxiv / SSRN 等）印成 `[EB/OL]`，arXiv 地址可由 DOI 推出，表单类型显示「网页 EB」。
- 每次查找带 `requestId`；`writing:reference-cancel` 中止；浮层关闭、换文稿、
  再次查找都取消上一个，迟到的结果不写入。

## 五、导出菜单

底部沿用 `.manuscript-export-state`：有不全文献时多一行
`N 条文献不全` + `查看`（btn-quiet）。`查看` 关菜单、滚到第一条不全的条目并打开
它的 ReferenceSheet。「先审阅」那一行不动。

## 六、文案清单

标签：`缺`、`类型`、`作者`、`题名`、`期刊`、`报纸`、`会议录`、`出版者`、`学校`、
`出版地`、`年`、`卷`、`期`、`页码`、`DOI`、`URL`、`网站`、`取消`、`完成`、`查找`、
`按标题查找`、`编辑文献`、`查看`。
数据：`期刊论文 J`、`会议论文 C`、`学位论文 D`、`专著 M`、`报告 R`、`网页 EB`、
`其他 Z`、`N 条文献不全`。
状态：`查找中`、`—`。
错误：`没找到这个 DOI`，其余由 `describeError` 生成。

## 七、文件与接口

- 新增 `shared/writing/citations/fromCsl.ts`（`fromCsl`、`mergeReference`、`fillMissingReference`）、
  `missing.ts`（`missingFields`）、`doi.ts`（`findDoi`）；`index.ts` 只新增
  `formatReference`。
- 新增 `main/writing/references/{lookup,ipc}.ts`、`e2e/fakeDoi.mjs`。
- 新增 `renderer/src/writing/references/` 下的 `ReferenceSheet.tsx`、`CitationSheet.tsx`、
  `referenceFields.ts`、`referenceFill.ts`；改
  `editor/bibliography.ts`、`ReferencePicker.tsx`、`ManuscriptView.tsx`、`styles.css`。
- `shared/types.ts` 的 `WritingApi` 加四个方法；`preload/index.ts` 加对应转发；
  `main/writing/ipc.ts` 调 `registerReferenceIpc()`。
- 编辑器接口（perf 已落地）：`updateReference`、`setCitationLocator`、
  `onOpenReference`、`onOpenCitation`。缺失时用 `typeof … === 'function'` 兜底，界面不报错。

## 八、中途发生什么

| 中途 | 结果 |
|---|---|
| 查找中关浮层 | 取消上一个；迟到结果不写 |
| 查找中换文稿 | 同一条：取消，迟到结果不写 |
| 查找中再点查找 | 取消上一个，只认最后一次 |
| 断网 / 超时 / 500 / 404 | 浮层里一行错误，字段不动 |
| 自动补全回来时用户已改过 | 放弃自动结果 |
| 浮层开着时引用被删光 | 「完成」照常保存这条文献 |
| 文献编辑后 ⌘Z | 文献编辑不进编辑器历史；引用页码进 ⌘Z |
| 900 宽 / 深色 / 减少动效 | 浮层不出窗口、不被裁；高亮直接显示 1.2s |

## 九、验收

`pnpm -s typecheck`、`pnpm -s test`；`out-e2e-refs` 构建逐个跑
`writing-references`、`writing`、`writing-io`、`writing-structure`、`writing-aside`、
`ui-polish`。截图浅/深、1280 与 900 放 `/tmp/aside-e2e/shots/refs/`。
