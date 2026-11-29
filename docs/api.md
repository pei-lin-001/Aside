# 接口约定

这份文档写界面与核心之间怎么说话。方向见 [plan/platform.md](plan/platform.md)，领域对象与术语见 [model.md](model.md)，鉴权与秘密见 [security.md](security.md)。接口要改，先改这里。

今天的接口只有一种传输：`window.api`（`src/shared/types.ts` 的 `Api`，43 个方法，经 preload 的 `contextBridge` 走 IPC）。下面是平台化后的形状；今天的 IPC 是它的第一份实现，不是另一套。

每条规则标出状态：

- **现状**：今天已经这么做。
- **平台化后**：目标。

---

## 一、一份定义，两种传输

- **一份类型，两种传输。** 接口在 `packages/shared` 里定义一次，由它生成两种实现：核心内嵌时走 IPC，远程时走 HTTPS + WebSocket。界面只认这一份，不知道自己在跟哪一种说话。

  **现状**：类型在 `src/shared/types.ts`，`src/preload/index.ts` 逐方法转给 IPC 通道；渲染层只 import 类型，不拼通道名。
- **一份校验，两处生效。** 运行时校验从同一份定义生成，用 **zod**。核心不信任传进来的 JSON；界面不信任回来的 JSON。

  **现状**：没有校验层。主进程逐个方法查参数（`Array.isArray(providers)`、`typeof path !== 'string'`、路径上限），校验规则散在 `src/main/index.ts` 和各个 handler 里；界面信任返回值。

- **43 个方法按对象分组**（现状的分组，平台化后就是资源）：

| 组 | 方法 | 对应 |
|---|---|---|
| 设置 | `getSettings` `saveSettings` `appInfo` `revealData` | `/api/v1/settings`、`/api/v1/info` |
| 供应商 | `keyStatus` `setKey` `secretAvailable` `modelMeta` `modelCatalog` `cloudAccount` | `/api/v1/providers`、`/api/v1/providers/{id}/keys` |
| 对话 | `listSessions` `loadSession` `saveSession` `deleteSession` `clearSessions` `usageHistory` `suggestTitle` | `/api/v1/conversations`、`/api/v1/usage` |
| 生成 | `chat` `abort` `approveTool` `onChatEvent` | `/api/v1/tasks`（见第五节） |
| 笔记 | `listNotes` `getNote` `searchNotes` `saveNote` `deleteNote` | `/api/v1/notes` |
| 项目与文件 | `listProjects` `openProject` `removeProject` `readDoc` `releaseDoc` `listDocDir` `indexDocFiles` `probeDocPaths` `watchDoc` `onDocChanged` | `/api/v1/projects`、`/api/v1/projects/{id}/files` |
| 附件 | `pickAttachments` `saveAttachment` `readAttachmentImage` `openAttachment` | `/api/v1/attachments` |
| 数据 | `exportSessions` `clearCapabilityCache` `openLink` | `/api/v1/export`、`/api/v1/cache` |

  两个通道（`onChatEvent` / `onDocChanged`）平台化后并进一条事件流。`platform` 是本机事实，留在 preload，不进接口。

---

## 二、HTTP

| 规则 | 做法 |
|---|---|
| 路径 | `/api/v1/...`，按资源组织：名词复数、一层资源一段，动作走方法而不是路径里的动词 |
| 传输 | JSON；请求和响应的 `Content-Type: application/json`，二进制走 blob 存储（见 [data.md](data.md)） |
| id | 不透明字符串。界面不解析、不推断、不按 id 排序；今天的 id 是随机串加时间戳的短串（`uid()`），平台化后由核心发 |
| 时间 | epoch 毫秒。现状：`createdAt` / `updatedAt` / `firstTokenAt` 全是毫秒数；只有导出文件里的 `exportedAt` 是 ISO 字符串 |
| 列表 | 游标分页：`?limit=` 与 `?cursor=`，返回 `{ items, nextCursor }`；`nextCursor` 为 `null` 表示到底 |
| 写请求 | 接受 `Idempotency-Key` 头。同一个键第二次到达时返回第一次的结果，不再执行一次 |

- **游标的形状**是核心的私事，客户端只原样回传。
- **幂等键由客户端发**：一次读者动作一个键，重试沿用同一个键。断网重发、超时重试、双击都靠它只生效一次。没有键的写请求按「每次都是新动作」处理。
- **列表默认不用偏移量。** 现状：`listSessions()` 一次返回全部（按更新时间倒序），`doc:list` 一次最多 300 行并把 `total` 一起给它，`doc:index` 一次最多 4000 个文件。这些上限平台化后要么变成 `limit` 的默认值，要么去掉。

---

## 三、错误信封

```json
{ "error": { "code": "conversation_not_found", "message": "对话已经不在了。", "detail": "sessionId=s_8f3… deletedAt=1733…" } }
```

| 字段 | 是什么 |
|---|---|
| `code` | 稳定的机器字符串：小写下划线，`<对象>_<状态>`。客户端按它分支，永远不按 `message` 分支。 |
| `message` | 中文，给读者看的一句话，守 [design.md](design.md) 第七节：发生了什么 + 怎么办。不道歉、不卖萌、不写「出错了」。 |
| `detail` | 技术细节，给开发者：原始响应、状态码、字段名、id。界面把它收在 `详情` 后面（等宽、可选中、可复制）。 |

- **只有一种错误形状。** 成功不带信封，错误一定带。HTTP 状态码照样有意义（下表），但客户端读的是 `code`。
- **同一个 `code` 只有一个 `message`。** 换措辞是改文案，不是发新码。
- **`detail` 可以为空**，位置不能省：客户端和日志都按这三个字段读。

### 状态码对照

| 状态 | `code` 形状 | 什么时候 | 读者看到 |
|---|---|---|---|
| 400 | `*_invalid` | 字段缺、类型错、超出范围 | 说清哪个字段不对、怎么改 |
| 401 | `auth_missing` / `auth_invalid` | 没有令牌、令牌不对或过期 | 重新登录（桌面：重新配对） |
| 403 | `auth_forbidden` | 令牌有效但没有这个设备的权限，或该动作需要批准而未批准 | 说清需要什么 |
| 404 | `*_not_found` | 对象不存在、已删除，或不在可访问范围内 | 说清它不在了 |
| 409 | `*_conflict` | 版本冲突、幂等键复用但请求体不同 | 说清是哪一边先改了 |
| 413 | `payload_too_large` | 正文或附件超限 | 说清上限与怎么办 |
| 422 | `*_rejected` | 语义上不成立（上下文超限、模型不收这种附件） | 说清为什么、怎么改 |
| 429 | `rate_limited` | 限流，供应商或本地 | 说清多久后再试 |
| 5xx | `*_failed` / `upstream_failed` | 我方或上游出错 | 说清发生了什么、能不能重试 |

- **现状**：没有信封，也没有 `code`。IPC 把异常摊成一段字符串，`shared/errors.ts` 的 `describeError()` 按 HTTP 状态、错误信封里的 `code` / `type` 和 Node 的 error code 归类成一句中文，原文进 `detail`。没有机器可读的码，客户端只能读文字。
- 平台化后：`describeError()` 保留，负责把上游、Node 和 fs 的失败变成上表的 `code` 与中文；界面不再自己判断。

---

## 四、事件流

- **每个客户端一条 WebSocket。** 所有推送走这一条，不为每类事件单开连接。
- **每条事件带自己的对象**：

```json
{ "seq": 1841, "type": "generation.delta", "objectId": "conversation:s_8f3", "…": "…" }
```

| 字段 | 作用 |
|---|---|
| `seq` | 每个客户端连接窗口内单调递增；重连后从这里接着收 |
| `type` | 点号分段的家族名（下表） |
| `objectId` | 这条事件属于哪个对象：对话、分支、任务、论文。**按它路由**，不按「屏幕上显示的是什么」 |

- **按对象路由，不按屏幕。** 规则来自 [interaction.md](interaction.md) 第四节：一次生成属于它所在的对话和线程。读者切到别的对话，事件照样落到它自己的对象上。今天的 `ChatEvent` 以 `requestId` 路由、`doc:changed` 以项目与路径路由，就是这个意思。
- **重连续传。** 重连时带上最后收到的 `seq`，服务端从它之后重放。重放窗口有限；超出窗口时服务端返回一个明确的信号（`resync_required`），客户端重新拉一次状态，再从新的 `seq` 接上。客户端不做自己的补偿推断。
- **事件是通知，不是真值。** 收到事件之后要的状态靠拉取；事件丢了、重了、乱了，界面最多落后一帧，不会写坏数据。

### 事件家族

| 家族 | 内容 | 今天的对应 |
|---|---|---|
| `generation.*` | 增量文本（回答 / 思考）、一轮结束、用量、停止、错误 | `ChatEvent` 的 `delta` / `usage` / `done` / `aborted` / `error` |
| `tool.*` | 工具行出现、状态变化、等待批准、批准结果 | `ChatEvent` 的 `tool`、`chat:approve`、`approvals.ts` |
| `approval.*` | 需要读者决定的动作（写文件、执行命令、发布） | 同上，平台化后单独成族 |
| `task.*` | 后台任务的排队、进度、完成、失败、取消 | 今天没有：生成是同步的一次调用 |
| `object.*` | 对象变了（对话改名、笔记保存、文件改动、论文导入） | `doc:changed` |

- **顺序只在同一个 `objectId` 内保证。** 两个对话同时生成，各自按自己的顺序到。
- **一次请求只属于一条线程**（同一条线程的第二问被忽略），这条规则在服务端也一样。

---

## 五、长任务

生成、解析、翻译、索引都在核心里做，各自是一个**任务**（task）：

| 方面 | 规则 |
|---|---|
| id | 每个任务一个不透明 id，界面上的一次操作一个 |
| 状态 | `queued` → `running` → `done` / `failed` / `cancelled`，只向前 |
| 进度 | 进度事件走 `task.*`，带已完成量与总量（没有总量时只报阶段） |
| 断线 | 客户端断开不影响任务；重连后按 `seq` 补上进度，或拉一次状态 |
| 重启 | 服务端重启后，`running` 的任务重新排队；`done` 的结果从存储读 |
| 取消 | 取消是请求，不是事实：状态变成 `cancelled` 以事件为准 |
| 结果 | 结果落到对象上（消息、译文、索引），不靠事件送达 |

- **现状**：生成已经有一个请求记录（`requestId → 对话、线程、消息`）和停止路径，但它活在窗口里：窗口关了就是停止，重开应用不会接着跑。后台任务、进度和重启后续跑都还没有。
- **`queued` 的任务在重启后仍在队列里**；重复执行要安全（幂等），部分完成的产物要么可用，要么丢弃重来。

---

## 六、版本与兼容

- **v1 内只做加法**：加字段、加事件家族、加端点都是兼容改动。改字段含义、删字段、改 `code` 是破坏改动。
- **破坏改动进 v2**：`/api/v2/...`，两版并行一段时间。
- **连接时核对兼容**：桌面与服务器第一次连线时互报接口版本与能力；对不上就明说（「服务器版本比应用新，先升级应用」），不半开工。
- **事件里的新增字段一律可选**：客户端不认识就忽略。

---

## 七、鉴权

- **桌面**：设备令牌，放在 `Authorization: Bearer <token>`。每台设备一个，可单独吊销。
- **浏览器**：cookie 会话，`HttpOnly`、`Secure`、`SameSite=Lax`，不放进 `localStorage`。
- **WebSocket 用同一次登录**：浏览器靠 cookie，桌面在连接时带上令牌，不在 URL 里放凭据。
- **秘密不下发**：供应商 key、SSH 私钥留在核心，任何接口都不返回明文；界面只能看到「已保存 / 可用 / 不可用」这类状态和原因（现状的 `keyStatus` 就是这个形状）。
- 登录方式、令牌寿命、吊销、审计和传输安全在 [security.md](security.md)。

---

## 八、待定

1. **分页的默认与上限**：每页多少条、`limit` 最大多少；今天 `doc:list` 是 300、`doc:index` 是 4000。
2. **幂等键的保存期**：服务端记多久（一天、一周），过期后同一个键再来的行为。
3. **重放窗口的大小**：按事件条数还是按时长；`resync_required` 之后客户端先拉哪个端点。
4. **`code` 的完整清单**：先按上表的形状定，具体有哪些码要等接口定稿时逐个列。
5. **zod schema 放在哪**：一份 schema 同时派生 TS 类型与校验器，还是类型手写、schema 单独一份。
6. **本机模式要不要也过一遍 HTTP 语义**：内嵌时走 IPC，但错误码、幂等键、任务生命周期是否完全一致。
7. **`ping` / 心跳与空闲超时**：多久没动静就判定断线。
