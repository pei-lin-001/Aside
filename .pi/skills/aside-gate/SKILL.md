---
name: aside-gate
description: 旁问 worker 交付前的检查门槛：跑类型检查、只筛选自己文件的 tsc 错误、只跑自己的测试文件、判断失败是不是别人的、以及按固定格式写交付报告。准备汇报完成、或被要求先跑检查时读它。
---

# aside-gate

先跑检查，再写报告。数字要来自实际输出，不能估。

## 一、类型检查

```sh
cd "$(git rev-parse --show-toplevel)"
pnpm -s typecheck          # 干净时无输出
```

只看自己文件的错误（tsc 的 `pretty` 关掉，路径才可过滤）：

```sh
pnpm -s exec tsc --noEmit --pretty false > /tmp/tsc.log 2>&1
status=$?
grep -E '^(src/main/writing/export/word|tests/writing/word)' /tmp/tsc.log
echo "tsc exit=$status"
```

- 路径正则换成你负责的目录；多个前缀用 `|`。
- `tsc exit=0` 就是干净。`tsc exit≠0` 但你的过滤结果为空：错误来自别人的文件——写进报告，不要去改。
- `pnpm -s typecheck` 与上面的 `exec tsc --noEmit` 是同一次编译，后者只是关了颜色和上下文。

## 二、测试

只跑自己的文件/一组文件（直接调 node，别经过 `pnpm test`）：

```sh
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/writing/word.test.mjs
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "tests/writing/word*.test.mjs"
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/writing/word.test.mjs tests/writing/plan.test.mjs
```

**陷阱**：`pnpm -s test tests/writing/word.test.mjs` 不是只跑这个文件。`test` 脚本里写的是 `tests/**/*.test.mjs`，追加的参数不会替换它，会把全量 1700 多个测试跑一遍。

全量套件只在负责人要求时跑，并封顶：

```sh
perl -e 'alarm 600; exec @ARGV' pnpm -s test
```

端到端按 `aside-e2e` 的步骤构建并只跑相关文件；交付前至少跑一次你改到的那个 e2e 文件，整条命令 `alarm 600` 封顶，跑完确认没有残留的 Electron。

### 页面规格测试

改动只要会出现在某一页上（样式、DOM、浮层、尺寸、缩放），交付前除了自己的测试，还要跑这一页的规格测试；它红了就算没完成，即使你自己的测试全绿。

| 页面 | 规格 | 测试 |
|---|---|---|
| 文稿页 | `docs/design.md`「文稿页：一张 A4 与三条带」 | `e2e/writing-page.e2e.mjs` |

规格本身要改，先问负责人，不要为了让测试变绿去改断言。

## 三、判断失败归属

- 你的文件失败：修到通过，再报告。
- 别人的文件失败（包括 `pnpm -s test` 里其他目录的测试）：报告里写清文件、测试名、错误原文，不改别人的代码、不改测试让它变绿。
- 同一个问题连续两次解决不了（同一命令同样失败、测试两次不过、构建报看不懂的错、命令卡住）：停止重试，用 `ask_lead` 说明在做什么、完整报错、试过什么、最可能的猜测。

## 四、报告格式

汇报只写这四块，短句，可核对：

```markdown
## 改动文件
- path：一句话说明改了什么

## 检查结果
- `pnpm -s typecheck`：干净
- `node --test tests/writing/word.test.mjs`：31 通过，0 失败
- `e2e/writing-io.e2e.mjs`：7 通过，0 失败（alarm 600 内）
- 截图：看了 out-dev-editor/shots/xxx.png（浅/深），无压字/截断问题

## 假设与自定细节
- 不影响接口、我自己定的做法（例如默认值、文件名、错误文案）

## 留给负责人的问题
- 需要拍板或需要别人改的事；没有就写「无」
```

## 五、红线

- 不跑 `pnpm install/add/remove`（沙箱没网，会删 Electron）；不跑 `tests/seed.mjs`。
- 不读写 `~/Library/Application Support/study-chat`；不发真实模型请求。
- 不碰 git 状态（commit / stash / checkout / reset）。
- 不启动应用；截图/基准只能用隐藏窗口的 throwaway harness，并确认它退出。
- 临时脚本放 `/tmp`；不改与本任务无关的文件，不顺手格式化。
