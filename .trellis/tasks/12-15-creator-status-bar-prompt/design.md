# Design: 状态栏 AI 生成提示词接入运营平台与上限放宽

## 1. 复用调研

- **Shared 状态栏契约**：复用 `packages/shared/src/status-bar/schema.ts`（`STATUS_BAR_LIMITS`、`StatusBarTemplateDraftSchema`）、`check.ts`（`checkStatusBarTemplate`）与 `parse.ts`（`STATUS_MAX_LINES`）。前端 `status-bar-editor.tsx`、`character-editor-status-bar.tsx` 均直接引用 `STATUS_BAR_LIMITS.items`，改共享常量即全端同步，无需新增前端代码。
- **运营托管配置机制**：复用 `packages/admin-client/src/managedConfigTypes.ts` 的 `defineManagedConfig`（与 `creator_assistant_prompt` / `story_memory_prompt` 一致）以及 2026-12-11 落地的数据驱动校验器 `admin.validate_managed_config_value`。仅在 `admin.managed_config_keys` 登记一行、在 `managedConfigs.charactersAndGrowth.ts` 登记一处即可让 Admin 通用文本编辑器与 `mijing-admin` CLI 自动生效，不新增自定义编辑器组件也不改校验函数。
- **后端配置读取**：复用 `packages/backend/src/platform/runtime-config.ts` 的 `fetchRuntimeConfigEntryStrict`，参考 `packages/backend/src/features/creator-assistant/chat.ts` 与 `packages/backend/src/features/story-memory/config.ts` 的“严格读取 + 超时隔离 + 合法校验 + 默认回退 + 降级观测”模式。
- **状态栏 AI 执行链路**：复用 `packages/backend/src/features/generation/tasks/creator-status-bar.ts` 与 `creator-status-bar-prompts.ts`，创作者建卡、玩家工具箱与运营批量生成三条入口共享同一套 `resolveCreatorStatusBarPrompt`，不拆出重复实现。

## 2. 最小充分方案

1. **Shared（`packages/shared/src/status-bar/`）**：
   - `schema.ts`：`items: 25`，`definitionMaxChars: 5000`。
   - `parse.ts`：`STATUS_MAX_LINES: 160`（适配 25 项含重复分区与多行清单，继续维持单行/总行有界，防 ReDoS）。
   - 新增 `creator-prompt.ts`（由 `status-bar/index.ts` 导出）：定义 `CREATOR_STATUS_BAR_PROMPT_KEY = 'creator_status_bar_prompt'`、`CREATOR_STATUS_BAR_PROMPT_MAX_CHARS = 20_000`、`CreatorStatusBarPromptSchema`、`DEFAULT_CREATOR_STATUS_BAR_PROMPT`（引用 `STATUS_BAR_LIMITS` 保持单一真源）。
2. **Admin Client（`packages/admin-client/src/managedConfigs.charactersAndGrowth.ts`）**：
   - 在「角色与大厅」分组新增 `creator_status_bar_prompt` 的 `defineManagedConfig`，`kind: 'text'`、`maxTextChars: CREATOR_STATUS_BAR_PROMPT_MAX_CHARS`、`defaultValue: DEFAULT_CREATOR_STATUS_BAR_PROMPT`。
   - 不在 `configEditorRegistry.tsx` 注册重复自定义编辑器，直接复用 `GenericTextConfigEditor`（已含实时 Zod 校验与字数统计）。
3. **Database Migration（`packages/shared/migrations/20261215_creator_status_bar_prompt.sql`）**：
   - 单事务 + `SET LOCAL lock_timeout = '5s'`，幂等 `INSERT ... ON CONFLICT DO UPDATE` 写入 `admin.managed_config_keys`（`value_kind = 'text'`, `max_text_chars = 20000`, `validator = NULL`）。
   - 事务内用 `admin.validate_managed_config_value` 自检合法文本通过，空白/JSON/超长文本报错 `22023`。不改 `admin.validate_managed_config_value` 函数体，不改表结构（无需改 `docs/db/registry.yaml`）。
4. **Backend（`packages/backend/src/features/generation/tasks/`）**：
   - `creator-status-bar-prompts.ts`：`CREATOR_STATUS_BAR_SYSTEM` 改为直接重导出 `DEFAULT_CREATOR_STATUS_BAR_PROMPT`（兼容存量导入），并新增 `resolveCreatorStatusBarSystemPrompt(callerSignal?: AbortSignal)`：
     - 调用 `fetchRuntimeConfigEntryStrict(CREATOR_STATUS_BAR_PROMPT_KEY, signal)`（5 秒独立超时与 `callerSignal` 合成）；
     - 若 `callerSignal?.aborted` 则直接上抛（快速中止）；
     - 命中且通过 `CreatorStatusBarPromptSchema` 返回运营版本；
     - 未发布（`entry === null`）静默回退默认值；
     - 读取失败或内容非法通过 `observation.emit` 记 `warn` 后回退 `DEFAULT_CREATOR_STATUS_BAR_PROMPT`，保证状态栏 AI 可用。
   - `creator-status-bar.ts`：在 `produceTemplate`、`describeCreatorStatusBarItem`、`completeCreatorStatusBar` 入口各解析一次 `systemPrompt` 并传入 `callJson`/`send`，单次请求最多重试 3 次共用同一版提示词，避免重试中途版本漂移及重复读库；保持文件在 500 行复杂度红线内。
5. **手册与写卡助手同步**：
   - 更新 `packages/backend/src/features/creator-assistant/manual/` 和 `packages/shared/src/api/creator-assistant.ts` 中的旧上限说明（12 项 / 3000 字 → 25 项 / 5000 字）。

### 拒绝的过度设计

- 不额外引入进程内 TTL 缓存：状态栏 AI 是低频作者/玩家配置工具，`fetchRuntimeConfigEntryStrict` 走 Prisma 直连主键查询（毫秒级），现读现生效最符合运营调优预期。
- 不拆分多段 prompt key（如把纯虚构声明与样式规则拆成多个 key）：运营希望在后台完整查看并调整整个状态栏 AI System Prompt，格式与语义仍由代码层 `response_format: json_object` + `StatusBarTemplateDraftSchema` + `checkStatusBarTemplate` 兜底。

## 3. 可靠性与故障模型

- **超时**：读运营配置限时 `5_000ms` 并与 `callerSignal` 组合；单次模型调用沿用 `120_000ms`。
- **降级**：配置未发布、数据库短暂抖动或配置值意外不合法时均回退 `DEFAULT_CREATOR_STATUS_BAR_PROMPT`，不阻断创作者建卡或玩家工具箱；若读取失败或校验失败发 `creator_status_bar.prompt.degraded`（`warn`）观测事件，不输出提示词正文。
- **取消与并发**：请求开始即检查 `callerSignal`，用户关闭页面时中止读配置与上游调用；单请求内 3 次模型重试复用同一次读取的提示词，不产生竞态漂移。
- **幂等 / 事务 / 计费 / 限流**：无新写库与计费逻辑；沿用既有 `acquireStatusBarAi` 闸门（同用户 1 并发 / 3s 间隔 / 进程 16 并发）与 `admin` 发布 RPC 幂等机制。

## 4. 演进与恢复

- **发布顺序（先代码或先库均可兼容）**：
  - 代码先于迁移上线：读库查不到 `creator_status_bar_prompt` 行，后端平滑回退新默认 `DEFAULT_CREATOR_STATUS_BAR_PROMPT`，新上限与新默认提示词立即生效。
  - 执行迁移 `20261215_creator_status_bar_prompt.sql`（TEST → 生产）后，Admin 与 CLI 立即支持草稿/发布/回滚。
- **旧数据兼容**：放宽上限（12→25、3000→5000、80→160）完全向后兼容所有存量角色卡状态栏与历史快照。
- **回滚**：
  - 提示词内容问题：直接在 Admin/CLI 回滚历史发布版本，或撤回至内置默认版。
  - 需下线托管 key：执行退役 SQL 将 `admin.managed_config_keys.retired_at = now()` 并置空 `value_kind/max_text_chars/validator`，删除 `runtime_config` 对应行。
