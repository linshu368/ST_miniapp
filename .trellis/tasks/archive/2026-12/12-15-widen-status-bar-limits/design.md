# 技术设计：放宽状态栏 25 项上限配套的数据库字节约束与状态模型输出上限

## 1. 复用调研

- 数据库约束来源：`packages/shared/migrations/20261119_status_bar_v2.sql` 定义了三处长度 CHECK：
  - `app_core.characters`：`characters_status_bar_detail_check`（`<= 16384` bytes，生产 `PROD-DB` 估算 ~1,510 行）
  - `app_core.user_character_preferences`：`user_character_preferences_status_bar_detail_check`（`<= 16384` bytes，生产 `PROD-DB` 估算 ~593 行）
  - `experience.chat_status_snapshots`：`chat_status_snapshots_text_check`（`char_length BETWEEN 1 AND 8000`，生产 `PROD-DB` 估算 ~68,300 行）
  - `app_core.character_creations`、`app_core.character_versions` 及 `record_chat_status` / `set_character_status_bar` / `mutate_creator_character` 均无额外硬编码 `16384` 或 `8000` 校验，无需改动函数体。
- 对话状态模型调用：`packages/backend/src/features/generation/tasks/status-bar-model.ts` 的 `MAX_OUTPUT_TOKENS`（当前 `3_000`），主通道 Surplus（默认 `gemini-3-flash-preview`）与兜底通道（默认 `deepseek-v4.1-flash-1017`）共用此常量；`MAX_RESPONSE_BYTES = 131_072` 与 `MAX_STREAM_BYTES = 1_000_000` 已充足，无需改动。
- 行解析器：`packages/shared/src/status-bar/parse.ts` 的 `STATUS_MAX_LINES`（当前 `160`），逐行有界正则无跨行回溯，提升至 `240` 零安全风险。

## 2. 可靠性与锁设计

- **问题根因**：UTF-8 中文每字 3 字节，`5000` 字状态栏定义本身约 `13–15 KB`，而 `statusDefinitionChars` 不计入 25 项的 `init`（单项最多 300 字）及 JSON 结构字节，满配合法模板在 Postgres `jsonb::text` 下可达 `18–25 KB`，超出 `16384` 字节。
- **低锁迁移策略（两段短事务）**：
  - **事务 1**（`lock_timeout = '5s'`, `statement_timeout = '30s'`）：前置核验表与约束定义只属于「旧版 `16384`/`8000`」或「目标版 `65536`/`16000`」（未知形状立即 `RAISE EXCEPTION` 回滚）；对仍为旧阈值的表在同一事务内 `DROP CONSTRAINT` + `ADD CONSTRAINT ... CHECK (...) NOT VALID`。`NOT VALID` 不扫描存量行，`ACCESS EXCLUSIVE` 仅持续毫秒级元数据更新，且提交瞬间即对所有新写入生效；因新约束严格宽于旧约束，存量行 100% 天然满足，不存在脏数据窗口。
  - **事务 2**（`lock_timeout = '5s'`, `statement_timeout = '60s'`）：对三处约束依次执行 `ALTER TABLE ... VALIDATE CONSTRAINT ...`（仅持 `SHARE UPDATE EXCLUSIVE` 锁，不阻塞线上并发读写 `chat_status_snapshots` / `characters` / `user_character_preferences`），并在末尾 `DO $verify$` 断言三处约束均存在、`convalidated = true` 且表达式包含新阈值。
- **上游模型兼容**：`6_000` output tokens 同时低于 Gemini Flash（65,536）与 DeepSeek v4.1 Flash（8,192）的接口硬上限，不会触发上游 `400 invalid max_tokens`。

## 3. 最小充分方案

- 不新增表、列、jsonb 键、RPC 或配置项，因此 `docs/db/registry.yaml` 坐标不变。
- 仅新增 1 个迁移文件，修改 2 个现有常量与对应单元测试断言。

## 4. 演进、发布顺序与回滚

- **兼容与顺序**：数据库迁移与应用代码完全独立且双向兼容（旧应用写 ≤16KB/8000 字天然满足新约束；新应用在常规长度下也兼容旧库，满配 25 项需新约束生效后落库）。标准执行顺序：先 TEST 库验证迁移 → 生产库执行迁移 → 合并发布代码至 `dev` / `main`（或并行推进，迁移先于满配 25 项落库生效即可）。
- **回滚**：代码可随时 revert；数据库回滚只有在确认库内不存在 `>16384` 字节的 `status_bar_detail` 或 `>8000` 字符的 `status_text` 时才需要缩回（一般放宽型安全上界优先保持，无需反向收紧；文件头仍提供精确核查与回滚 SQL）。
