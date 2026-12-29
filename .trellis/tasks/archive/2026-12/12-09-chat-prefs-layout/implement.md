# 执行计划

工作区：`worktrees/chat-prefs-layout`，分支 `codex/chat-prefs-layout`，基于 origin/dev。
发布路径：PR 合入 dev；然后从最新 main 拉 release 分支，只带本次提交，合入 main；最后 main 同步回 dev。

## 步骤

### 1. 迁移

- 新建 `packages/shared/migrations/20261209_user_reply_styles.sql`。
  - 内容：表、索引、COMMENT、RLS、授权、函数 `app_core.create_user_reply_style`。
  - 文件头写清：发布顺序、重跑方式、回滚语句。
- `docs/db/registry.yaml` 登记新表；迁移 README 补一节。
- 验证脚本 `scripts/test-user-reply-styles-migration.sh`，在本地 PG17 上跑：
  - 迁移连跑两遍，结果不变；
  - CHECK 拒绝空值、超长值、首尾带空白的值；
  - 第 6 个被拒；
  - 两个会话交叉执行建标签，最终不超过 5 个；
  - 软删除后可以再建；
  - 只有 `service_role` 有权限。
- 关卡：本地脚本通过后在 TEST 执行，用 inspect 核对表结构；然后在生产执行，再只读核对表、函数、授权。

### 2. 共享契约

- 新建 `shared/src/api/custom-reply-styles.ts`，并从 `conversations.ts` 再导出。
- `UserGenerationConfig` 加 `custom_reply_styles?`。
- 运行 `pnpm --filter @miniapp/shared test` 和所有消费者的 typecheck。

### 3. 后端

- 新建仓库 `UserReplyStylesRepository.ts`。
- 新建路由 `routes/custom-reply-styles.ts`，在 `routes/conversations.ts` 注册。
- `readGenerationConfig` 并行读自己加的标签。
- `render-instructions.ts`：拼进 `{{USER_CUSTOM_INSTRUCTIONS}}`，标签名不喂。
- `generate.ts`：每轮日志加 `customReplyStyles`。
- 补测试：
  - `render-instructions` 已有测试，补组合用例：开、关、只有自己加的、只有文风偏好、都为空渲染「暂无」、超过 5 条只取前 5 条；
  - 路由补 400、404、409 用例。按现有路由测试的写法；没有对应测试文件的，在规划审核时确认要不要新建。
- 运行：
  - `pnpm --filter @miniapp/backend typecheck`
  - `pnpm --filter @miniapp/backend test`
  - `pnpm lint:backend-logging`

### 4. 前端

- 按 design 拆组件：先搬原有逻辑、不改行为，再改布局。
- `reply-preference-display.ts` 加说明展开计数，补到已有测试里。
- 新建 `lib/api/custom-reply-styles.ts`、`use-custom-reply-styles.ts`。
- `packages/ui-tests`：
  - fixture 加两个自己加的标签；
  - mock 路由加 POST、PATCH、DELETE；
  - `@chat` 场景检查标题「自定义」、前三项顺序、新建后出现标签、加满 5 个后「＋」禁用。
- 运行：
  - `pnpm --filter @miniapp/frontend typecheck`
  - `pnpm --filter @miniapp/frontend test`
  - `pnpm --filter @miniapp/frontend lint`
  - `pnpm lint:complexity`
  - `pnpm --filter @miniapp/frontend build`
  - `pnpm test:ui --grep @chat`

### 5. 全仓

- `pnpm -r typecheck`
- `pnpm lint:db-contract`
- `node scripts/complexity-budget.mjs update`：拆小以后收紧基线。

### 6. 发布

- 开 PR 合入 dev，Quality Gate 通过后合并。
- release 分支合入 main，然后确认：
  - Railway 后端部署成功；
  - Vercel 前端部署成功，TG 与 Web 两个项目都要看。
- 同步 main 回 dev。

### 7. 线上核对

- 用自己的测试号在生产上：新建 → 发一轮 → 在 Railway 日志里看到 `customReplyStyles: 1` → 关掉 → 再发一轮看到 0 → 删除。
- 24 小时后对比聊天页 P95、每轮准备阶段的报错。

## 回滚点

- 迁移执行后、后端上线前：不需要回滚，旧后端不认识新表。
- 后端上线后：Railway 回退到上一版；不再注入，数据保留。
- 前端上线后：Vercel 回退到上一版。

## 人工场景

- TG 安卓、iOS，以及 Web（Chrome 设备模拟只作参考，以真机为准），每端都走：
  - 打开「自定义」，看第一屏；
  - 加一个标签，不填名字；
  - 开关它；
  - 修改它；
  - 删除它；
  - 连续加到 5 个；
  - 夜间、白天各看一遍；
  - 新设备前两次打开自动展开说明，第三次收起。
