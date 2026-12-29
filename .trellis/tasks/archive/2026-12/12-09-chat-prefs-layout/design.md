# 设计

## 复用调研

| 检索对象                                                        | 结论                                                                                                     |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `components/chat/chat-reply-preferences.tsx`（416 行）          | 重写布局，拆成多个文件；壳子、开合手势、`maxContentHeight` 沿用                                          |
| `use-chat-reply-preferences.ts`                                 | 复用全部写入逻辑：乐观更新、pending、失败回滚；只加「说明自动展开」和自己加的标签                        |
| `chat-drive-mode-picker.tsx`                                    | 复用 `hueAt` / `modeColor` 的金到粉配色，结构改成「点即按钮」的线                                        |
| `chat-narrative-person-picker.tsx`                              | 复用保存逻辑（可取消选择、名字失焦保存），只改布局                                                       |
| `reply-preference-display.ts`                                   | 复用 localStorage 读写和首次引导 key，新增说明展开计数                                                   |
| `lib/api/generation-config.ts`                                  | 复用查询 key 与缓存；自己加的标签用新的 mutation 写同一个缓存条目                                        |
| `shared/src/api/reply-style-options.ts`                         | 预设风格目录和开关 map 不动；新契约另起文件                                                              |
| `generation-config` GET/PATCH 路由                              | GET 的 config 多一个字段；PATCH 不动。新建、修改、删除用新路由，不塞进 PATCH，避免把整表塞进偏好合并逻辑 |
| `MiniappUserSettingsRepository.readGenerationConfig`            | 每轮只读一次的入口，在这里并行多查一张表                                                                 |
| `render-instructions.ts` 的 `{{USER_CUSTOM_INSTRUCTIONS}}` 替换 | 复用：开着的标签原文接在文风偏好后面，最后填入，不会被 marker 二次展开                                   |
| `update_reply_style_preferences` 等 RPC                         | 参照写法新增一个「建标签」RPC，用来原子地守住 5 个上限                                                   |
| `features.user_marks`                                           | 不用。说明展开只是本机展示偏好，与现有引导一致，不上服务端                                               |
| `packages/ui-tests` 的 `@chat` 场景                             | 扩展已有 fixture 和 mock 路由，不另写脚本                                                                |

## 方案

### 1. 数据库（CONTRACT §3.2）

**新表 `app_core.user_reply_styles`**

- **含义**：用户自己加的回复风格标签。每人多行，单独建子表，不往 `user_preferences` 里加 jsonb。
- **性质**：E（用户看得到的对象，带自己的生命周期 `deleted_at`）。
- **列**
  - `id uuid pk default gen_random_uuid()`
  - `user_id uuid not null references app_core.users(id) on delete cascade`：同域 FK。
  - `name text not null`：CHECK `= btrim`，1～5 字。
  - `instructions text not null`：CHECK `= btrim`，1～300 字。
  - `is_enabled boolean not null default true`
  - `created_at`、`updated_at timestamptz not null default now()`
  - `deleted_at timestamptz`：软删除时间。
- **索引**：`(user_id, created_at, id) where deleted_at is null`。
- **权威写入**：`backend/src/infrastructure/repositories/UserReplyStylesRepository.ts`（新文件）。
- **读者**：
  - 每轮准备阶段（注入 prompt）；
  - GET generation-config（给界面用）；
  - 运营按需只读汇总（名字、内容、开着的比例）。要做看板时另建 `analytics` 视图，这次不建。
- **生命周期**：跟功能同生同灭，永久保留。删除只写 `deleted_at`，留作数据。
- **跨域**：无。
- **同一事实是否已有表维护**：没有。预设风格目录是运营配置，不同性质。
- **权限**：开 RLS，只授 `service_role`。表和列都写 COMMENT，`registry.yaml` 同一个 PR 登记。

**函数 `app_core.create_user_reply_style(p_user_id uuid, p_name text, p_instructions text) returns app_core.user_reply_styles`**

- 用 `pg_advisory_xact_lock(hashtext('user_reply_styles:' || p_user_id))` 按人串行：先数没删的，到 5 个就抛 SQLSTATE `P0001`、消息 `user_reply_style_limit`，否则插入。
- 两个请求同时提交也不会超过 5 个。
- `SECURITY INVOKER`，只授 `service_role`。
- 修改、软删除用普通 UPDATE，条件 `user_id + id + deleted_at is null`，不需要函数。

### 2. 共享契约（`shared/src/api/custom-reply-styles.ts`，新文件）

- 常量：`MAX_CUSTOM_REPLY_STYLES = 5`、`CUSTOM_REPLY_STYLE_NAME_MAX = 5`、`CUSTOM_REPLY_STYLE_INSTRUCTIONS_MAX = 300`。
- `CustomReplyStyleSchema`：`{ id: uuid, name, instructions, enabled }`，strict。
- 请求：
  - `CreateCustomReplyStyleRequest`：`{ instructions, name?: string | null }`；
  - `UpdateCustomReplyStyleRequest`：`{ instructions?, name?, enabled? }`，至少带一个。
- 响应：
  - 新建、修改返回 `{ style }`；
  - 删除返回 `{ id }`。
  - 只回受影响的那一条，前端按 id 合并，避免并发切换时旧的整表覆盖新状态。
- `deriveCustomReplyStyleName(instructions)`：折叠空白，取前 5 个字符，去掉末尾标点和空白。服务端以它为准，前端用同一个函数预览。
- `UserGenerationConfig` 加可选字段 `custom_reply_styles?: CustomReplyStyle[]`：没删的，按 `created_at` 排，最多 5 条。可选是为了兼容「前端先上、后端还没上」的短暂窗口，缺省按空处理。

### 3. 后端

**路由 `routes/custom-reply-styles.ts`（新文件，`@frontend-ready: true`，需要登录，游客不可用）**

- `POST /api/v1/custom-reply-styles`
  - 201 `{ style }`；
  - 400 字段无效；
  - 409 `CONFLICT`「最多 5 个」。
- `PATCH /api/v1/custom-reply-styles/:id`
  - 200 `{ style }`；
  - 404 不存在、不是本人的或已删；
  - 400 字段无效。
- `DELETE /api/v1/custom-reply-styles/:id`
  - 200 `{ id }`；
  - 404 同上。重复删除也是 404，前端把 404 当成已删处理。

**仓库 `UserReplyStylesRepository`**

- 方法：`listActive`、`create`（RPC）、`update`、`softDelete`。
- 每个调用都带 `AbortSignal.timeout(5_000)`，不重试。写入都由用户触发，失败时提示重试。

**生成链路**

- `readGenerationConfig` 和偏好查询并行发出 `select … where user_id = $1 and deleted_at is null order by created_at, id limit 5`，走同一条直连，不增加串行等待。
- `renderPlatformInstructions` 拼 `{{USER_CUSTOM_INSTRUCTIONS}}` 的值：
  - 文风偏好原文在前，开着的自己加的标签的 `instructions` 依次在后，用换行分隔；
  - 标签名不喂；
  - 全部为空时仍为「暂无」。
- 喂的位置：用户 12-09 选定 A（第三层「用户手写要求」），不改运营模板。
- 这里只读生成那一刻的开关，重新生成用当前开关，和预设风格一致。

**日志**

- 每轮的 `conversation.instruction_slots.resolved` 加上 `customReplyStyles`，值是开着的数量。
- 新增三个业务事件：`reply_style.custom.created` / `updated` / `deleted`。
  - 字段：`styleId`、`instructionsLength`、`enabled`、`activeCount`。
  - 不记录名字和内容。
- 写入失败记 `reply_style.custom.write_failed`，带 `{ err }`。

### 4. 前端

**组件拆分（每个文件 < 500 行，每个函数 < 120 行）**

- `chat-reply-preferences.tsx`：壳子、顶栏（金色「自定义」）、按新顺序排各项。
- `chat-reply-style-picker.tsx`：标签、问号说明、「＋」。
- `chat-custom-reply-style-editor.tsx`：编辑框。
- `chat-reply-length-picker.tsx`：标题同行的四个按钮，带横线小图。
- `chat-drive-mode-picker.tsx`：改成「点即按钮」的线，图例挪到标题行，说明框只写说明。
- `chat-narrative-person-picker.tsx`：人称滑块和名字输入框改成同一行。
- `chat-reply-slot-cards.tsx`：记忆栏、可选项两张小卡。
- 文风偏好留在壳子里，或者单独一个小组件。

**数据**

- `lib/api/custom-reply-styles.ts` 提供三个 mutation：
  - 新建：成功后把 `style` 追加进缓存的 `config.custom_reply_styles`；
  - 开关：乐观更新，失败时只回滚仍停在本次值的那一条；
  - 修改、删除：成功后按 id 合并或移除。
- `use-chat-reply-preferences.ts` 只加「说明是否展开」的状态。标签的写入状态放进新 hook `use-custom-reply-styles.ts`，避免主 hook 继续膨胀。

**说明自动展开**

- 在 `reply-preference-display.ts` 新增 key `st.chat.reply-style-explain-auto.v1`，存一个计数。
- 第一次读取时，若首次引导 key 已经是 `'1'`，就记为 2：老设备，不自动展开。
- 每次打开抽屉，计数小于 2 就展开说明，并把计数加 1。
- 写入失败按「不展开」处理，避免每次都弹出。

**样式**

- 全部用 Tailwind 加既有 token，白天值在前，`dark:` 写夜间覆盖。
- 动效只动 transform 和 opacity。颜色沿用组件现有的 `transition-colors`，不加新的 keyframes，不用 backdrop-blur。

## 可靠性

- **超时**：新路由的数据库调用都是 5 秒。每轮多出的那条查询和偏好查询同一个 5 秒信号，任一失败就整轮失败。这和现在「偏好读不到就不生成」一致，不降级成静默丢掉用户的要求。
- **重试**：服务端不重试；前端失败时提示「未保存，请重试」并回滚。
- **幂等**：新建不幂等。前端在 pending 期间禁用保存，防止连点出两条；万一出现两条，用户能看到、能删。修改天然幂等。删除重复调用返回 404，前端按成功处理。
- **并发**：上限靠函数里的按人建议锁保证。开关、修改是单行 UPDATE，最后写入的生效；响应只回单条，前端按 id 合并，不会被旧响应整表覆盖。
- **容量**：每人最多 5 行；注入长度上限为 5 × 300 加上文风偏好 500，可接受。按 `user_id` 部分索引，每轮查询是索引扫描。
- **可观测性**：见上文日志部分，HTTP 终态沿用现有。

## 最小充分

- **不做**：
  - 看板、`analytics` 视图（有需要时再建）；
  - 修改历史（编辑直接覆盖）；
  - 服务端记录说明展开状态；
  - 运营审核或屏蔽词；
  - 给自己加的标签排序或拖动。
- **新增数量**：一张表、一个函数、一个契约文件、一个路由文件、一个仓库文件。前端拆出的文件是为了满足复杂度上限，不新增状态源。

## 演进与恢复

- **发布顺序**：迁移先在 TEST 跑 → 再在生产跑 → 部署后端 → 部署前端。旧后端不认识新表，先执行迁移没有影响。
- **前后端兼容**：
  - 前端先上线时，config 里没有 `custom_reply_styles`，按空处理；点「＋」会得到 404，显示保存失败。这个窗口只有几分钟。
  - 后端先上线时，旧前端不认识新字段，zod 在前端不做 strict 解析，没有影响。
- **回滚**：
  - 前端或后端回退到上一版即可，新表留着无害；
  - 生成侧出问题时，回退后端就不再注入；
  - 数据库层面一般不需要回退，确需移除时先回退后端，再执行 `DROP FUNCTION …; DROP TABLE …`（写在迁移文件头）。
- **停止条件**：上线后 24 小时内出现任一情况就停：
  - 每轮准备阶段报错率上升；
  - 首字 P95 明显变差；
  - 出现大量「保存失败」。

## 可验证性

见 `implement.md`。要覆盖的路径：

- **失败路径**：
  - 超过上限：409，两个请求同时提交也一样；
  - 改或删别人的标签、已删的标签：404；
  - 字段非法：400；
  - 网络失败时回滚；
  - localStorage 不可用时不展开说明。
- **消费者校验**：
  - shared 测试；
  - 前端、后端、运营台的 typecheck；
  - 拼 prompt 的单测：开、关、删除、文风偏好为空等组合。
- **人工检查**：在 TG 安卓、iOS 和 Web 上，各走一遍新建、开关、修改、删除，以及第一屏能否看全。
