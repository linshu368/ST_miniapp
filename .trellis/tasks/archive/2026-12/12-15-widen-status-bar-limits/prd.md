# 放宽状态栏 25 项上限配套的数据库字节约束与状态模型输出上限

## Goal

在状态栏模板硬上限从「最多 12 项、整套定义 3000 字」提升至「最多 25 项、整套定义 5000 字」后，同步放宽数据库层残留的旧长度约束与对话期状态模型单次输出上限，确保写满 25 项 / 5000 字的合法状态栏从创作者发布、玩家工具箱保存到长线多人物对话更新全链路不因底层旧阈值报错或截断。

## Requirements

- **数据库 CHECK 约束放宽**（新增迁移 `packages/shared/migrations/20261215_status_bar_25_limits_alignment.sql`）：
  - `app_core.characters` 的 `characters_status_bar_detail_check`：`octet_length(status_bar_detail::text)` 上限从 `16384`（16 KB）放宽至 `65536`（64 KB），保留原有 `NULL` / `jsonb_typeof IN ('object', 'null')` 语义；
  - `app_core.user_character_preferences` 的 `user_character_preferences_status_bar_detail_check`：`octet_length(status_bar_detail::text)` 上限从 `16384`（16 KB）放宽至 `65536`（64 KB），保留原有 `NULL` / `jsonb_typeof = 'object'` 语义；
  - `experience.chat_status_snapshots` 的 `chat_status_snapshots_text_check`：`char_length(status_text)` 上限从 `8000` 放宽至 `16000`（`BETWEEN 1 AND 16000`）；
  - 使用 `NOT VALID` + 分事务 `VALIDATE CONSTRAINT` 模式避免在 `experience.chat_status_snapshots`（生产约 6.8 万行）上长时间持有 `ACCESS EXCLUSIVE` 表锁。
- **状态记录员输出与行解析上限同步**：
  - `packages/backend/src/features/generation/tasks/status-bar-model.ts`：`MAX_OUTPUT_TOKENS` 从 `3_000` 提升至 `6_000`（兼容 Gemini Flash 与 DeepSeek v4.1 Flash 8192 输出上限）；
  - `packages/shared/src/status-bar/parse.ts`：`STATUS_MAX_LINES` 从 `160` 提升至 `240`，兜底 `repeat`（最多 3 组）叠加多项清单/列表时的最大行数。
- 不改变任何外部 HTTP DTO 形状、状态栏语法格式、校验规则或计费口径。

## Acceptance Criteria

- [ ] `packages/shared/migrations/20261215_status_bar_25_limits_alignment.sql` 通过 `pnpm lint:migrations` 与 `pnpm lint:db-contract`，具备前置结构校验、短锁 `NOT VALID` + `VALIDATE CONSTRAINT`、幂等重放检测、事务内 `convalidated` 自检与完整回滚说明。
- [ ] 25 项且定义接近 5000 字、带完整 `init`（JSON UTF-8 约 18–25 KB）的状态栏模板不再受 16 KB 数据库约束拦截。
- [ ] `status-bar-model.ts` 主通道与兜底通道均按 `max_tokens: 6000` 请求上游，单测断言覆盖。
- [ ] `parse.ts` 的 `STATUS_MAX_LINES` 提升至 `240`，`packages/shared` 与 `packages/backend` 状态栏测试、全仓 typecheck 与复杂度门禁通过。

## Android/iOS 性能 P95 门禁

- 受影响页面：无（不修改前端页面组件、路由或首屏请求）
- 受影响接口：无首屏阻塞影响（仅放宽后台异步/手动状态更新的 `max_tokens` 上界与数据库写入 CHECK 阈值；正常中短状态栏模型遇到 `[/status]` 即 `stop`，不增加生成 token 数）
- Android 页面加载 P95：不适用
- iOS 页面加载 P95：不适用
- 接口 P95：不适用
- 数据来源与观测窗口：不适用
- 发布后验证、无可见样本/低样本及不适用说明：`not_applicable`——本次仅放宽数据库 CHECK 上界与后台状态模型 `max_tokens` 截断保护阈值，常规长度状态栏的实际输出长度与耗时不变。
