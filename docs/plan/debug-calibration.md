# 调试工具标定：拿 5 个已修缺陷量 `dbg` 的准头

时间盒 30 分钟，每个缺陷 5 分钟。探针只按「用户看到的现象」写，不读修复提交。
探针放在 `/tmp/aside-calib/probes/`（`u21.sh`、`u22u23.sh`、`explore*.json`）。

| 缺陷 | 探针（原文或路径） | 修复前结果 | head 结果 | 判定 |
|---|---|---|---|---|
| U21 5b085b7 选中文字点浮片「存入笔记」却被当成按别处 | `probes/u21.sh`：`goto conversation:HSISR 这周的计划`；`act select:msg-row[1]`；`eval` 给 `.note-pick` 加 `data-landmark=calib-note-pick`；`act click:calib-note-pick`；`eval` 读 `document.body.textContent.includes('已存入笔记')` | `{"chipStill":false,"kept":false}` — 浮片收掉、提示没出现、笔记没存 | `{"chipStill":false,"kept":true}` | **抓到** |
| U22 7c9515c 窗口 900 时分隔条可调范围为空却照样显示 | `probes/u22u23.sh`：`--w 900`，`goto conversation:HSISR 这周的计划`，`act click:note-button`，`eval` 读 `.margin-grip` 的存在与 `aria-valuemin/max` | `{"grip":null,"pane":null}` | `{"grip":null,"pane":null}` | **没抓到-探针没想到**（没走到右栏开着的样子：`click:note-button` 之后页面里既没有 `.margin-grip` 也没有 `[data-landmark=right-pane]`，选择器/状态选错，未取到 `aria-valuemin/max`） |
| U23 837c204 窄窗三栏时纸面只剩 292 宽，每侧留白应等于笔槽宽度 | `probes/u22u23.sh`（后半段）：`--w 900`，`goto manuscript:结合光谱先验的高光谱图像超分辨率方法`，`eval` 量 `.manuscript-body`/`.we-scroll`/`.we-page` 的宽、`paddingLeft`、`--note-slot`、`--note-slot-edge` | `.we-page` 宽 516，`paddingLeft` 24px，容器 `paddingLeft` 64px，笔槽 `--note-slot` = `42px + 32px + 8px` = 82px | `.we-page` 宽 739，`paddingLeft` 94.49px | **没抓到-探针没想到**（三栏状态没到：900 宽下 head 把左侧栏折了而旧树没折，两边比的是不同的布局；旧树纸面 516 而非 292，说明还差一个栏） |
| b434cd4 脚注光标：插入脚注后立即打字，字进了标记前那一句 | `probes/u24.sh`/`u24b.sh`：`goto manuscript:…`，正文里放光标（`act click:sheet-text`），`act "click:toolbar control=插入"`，`eval` 把「脚注」那行命名成 `calib-footnote` 后 `act click:`，**先 eval 断言状态**（`fn`/`caretIn`/`isCaret`/`bodyH`/`bodyParas`），再 `act type:甲乙`，再量一次 | 状态到了（`fn:1, caretIn:"footnote"`），`state0`：`isCaret:false`、`bodyH:38`、`bodyParas:1`；打字后 `bodyText:"甲乙"`、`bodyH:18` | `state0`：`isCaret:true`、`bodyH:18`；打字后同样 `bodyText:"甲乙"`、`bodyH:18` | **抓到但需人眼**（`state0` 上「脚注里光标没画」（`isCaret:false`）与「多出一行」（`bodyH` 38 vs 18）两项与 head 不同；「字进标记前那一句」没复现，打字两边都进了脚注） |
| c4f7e33 脚注开头：在已有脚注开头打字，字进了标记前那一句 | 同上脚本 `u24.sh 25`：插入脚注 → `type:甲乙` → `act key:Home`（断言 `offset:0` 且在脚注内）→ `type:丙` | **状态没到**：`state0`/`state1` 都是 `fn:0`（脚注是在 `Home` 之后才出现，`fn:1`），插入步不稳，后续读数不可信 | `state1` 起 `fn:0`（插入的脚注在打字后消失），同样没到状态 | **没抓到-探针没想到**（插入脚注这一步在两边都不稳：`.we-menu-item` 里找「脚注」行会撞到隐藏菜单里的同名行，点到时灵时不灵；断言把 `fn:0` 如实判成「状态没到」，没有当成没缺陷） |

五个缺陷里：抓到 1 个（U21）；抓到但需人眼 1 个（U24，只量到「光标没画」「多一行」两项）；因探针没到状态而无结论 3 个（U22、U23、U25）；真没抓到（状态到了、但两边一样）0 个。

没抓到（即无结论）的共同原因是「探针没走到用户那个状态」：U22/U23 用 `eval` 读几何却没先确认右栏开着 / 三栏同时存在能不能用 `goto`/`act` 到达，head 与旧树在 900 宽下布局还不同（head 折栏、旧树不折）；U25 的插入脚注一步本身不稳（`.we-menu-item` 里有隐藏菜单的同名行，点到的时灵时不灵），断言把 `fn:0` 如实判成「状态没到」而不是「没缺陷」。

这一轮新发现：**「状态没到」与「没缺陷」在输出里完全相同**——探针若不用一次 `eval` 把 `fn`/`caretIn`/`offset`/`isCaret` 读出来并先断言，U25 那两次 `fn:0` 会读成「脚注开头打字正常」，而它其实只是没插进去。

`dbg` 在这类问题上最该加强的地方（只列事实）：① 没有「按状态到达」的断言——`goto … --state overlay:…` 在 head 的 900 宽下直接报「页面上没有可以打开 X 的控件」，探针只能靠 `eval` 自己找，找不到时也返回 `ok`，于是「没到状态」和「没有缺陷」在输出里长得一样（U22 两边都是 `grip:null`）；② 浮片里的按钮没有稳定名字，U21 要先 `eval` 给 `.note-pick` 补一个 `data-landmark` 才能用 `act click:`，否则只能靠中心点碰运气；③ 旧工作树的 `cli.mjs` 没有 `run` 子命令，且会话在两条 bash 命令之间就被收掉，探针只好退化成一行串起 `start…stop` 的 shell 脚本，脚本形态的探针没法直接落到旧树上。

附：U21 里 `act select:msg-row[1]` 在旧树上没回报 `selection.length`（只回了 `at`/`settle`），但浮片照样出现、点击照样被吃掉，说明选择确实发生了；这是两次运行的输出差异，不影响结论。
