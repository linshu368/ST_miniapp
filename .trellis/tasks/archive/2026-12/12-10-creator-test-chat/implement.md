# 角色卡试聊 · 执行计划

分支 `codex/creator-test-chat`（自 origin/dev cba17654）。一个 PR → dev；发布按 `feedback_sync_main_to_dev`：发布分支拉最新 main，只带本任务提交。

## 阶段与验证

### P1 数据库迁移

1. 用 Supabase MCP / 只读连接取 TEST 与生产目标函数的 `pg_get_functiondef` 原文（`read_session_character_version`、`bind_creator_character_version`、`list_chat_session_groups`、`chat_folder_summary`、`fork_chat_session`、两个 analytics 实验视图），以原文为底改。MCP 未授权时以仓库最新迁移为底，并在 PR 写明需在执行前 diff 生产原文。
2. 写 `packages/shared/migrations/20261210_creator_test_chat.sql`（含回滚段）+ `tests/creator_test_chat.sql`（断言：快照读取、不绑版本、唯一一段、restart 软删旧段、非作者拒绝、列表排除、分叉拒绝）。
3. 更新 `docs/db/registry.yaml`（新表、新列）。
4. 验证：`pnpm lint:db-contract`；迁移测试在 TEST 库跑（Database Migration workflow）；扫描所有引用 chat_sessions/chat_history 的函数、约束、唯一索引确认无遗漏读者。

### P2 共享契约与后端

1. shared：`ChatSession.creator_test`、`CREATOR_TEST_MAX_ROUNDS`、test-session 请求/响应 schema、`creator_test` 轮次参数、错误码。`pnpm --filter @miniapp/shared test`。
2. `features/creator-test/`：路由 + RPC 仓库 + 偏好合并（复用 normalizePatch 规则）。
3. 生成链路：会话行带 `creator_test`；send 轮数上限；`prepareTurnInputs` 试聊分支；`resolveCreatorTestModel`；记忆关闭；settle 跳过累计轮数与邀请奖励。
4. 状态栏：忽略玩家模板、立即更新免费。
5. 汇总读者：listSessions、ranking-stats、deep-experience-stats、premium-first5 计数、畅聊用量。
6. 验证：`pnpm --filter @miniapp/backend typecheck && pnpm --filter @miniapp/backend test`；`pnpm lint:backend-logging`；`pnpm lint:complexity`。

### P3 前端

1. 编辑页「编辑｜试聊」与新卡置灰。
2. `/chat/[characterId]/test` 页 + `useChatPage` 试聊模式 + 顶栏、隐藏项、自定义数据源、只列畅聊面板、改设定提示、满 8 轮、延迟提交的删除/清空。
3. 验证：`pnpm --filter @miniapp/frontend typecheck && test && build`；`pnpm -r typecheck`。

### P4 联调与上线

1. TEST（Railway development + TEST 库）真实跑：新建试聊、畅聊出字、0 星尘、第 9 轮被拒、删一轮后可发、重写不加轮、改内容后接着聊/从头再聊、状态栏立即更新不扣费、/chats 看不到、作者畅聊次数不变、已公开卡 revision/审核状态不变。
2. 生产：迁移 → 确认生效 → 后端 → 前端；上线后只读核对：试聊会话 creator_test=true、usage_charges 无试聊扣费、/chats 接口不含试聊、正常对话成功率与上线前持平。

## 失败路径必须覆盖

- 卡未保存 / 非作者 / 卡已删除 → test-session 404/400，前端提示。
- 开场白或背景为空 → `creator_test_not_ready`。
- 畅聊栏目关闭或无在架模型 → `creator_test_unavailable`，前端提示「畅聊暂时不可用」，不扣费。
- 第 9 轮 → 409，前端回到「满 8 轮」状态。
- 非试聊会话带 creator_test 参数 → 400。
- 试聊偏好里的非法剧情模式/长度 → 丢弃回落平时，不报错。
- 延迟提交的删除/清空请求失败 → 恢复界面并提示。
- 生成中点清空 / 删除 → 按钮禁用（与现有忙碌态一致）。

## 本地验收

较大功能，收尾时建议纳入 `packages/ui-tests`：扩展 `@chat` 组的 fixture，加「试聊模式」场景（满 8 轮、改设定提示、删除撤销）；真实出字、计费仍需 TEST 环境验证。
