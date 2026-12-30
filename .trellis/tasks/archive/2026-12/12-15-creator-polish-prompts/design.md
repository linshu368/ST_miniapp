# Design: 角色卡背景与开场白润色提示词接入运营平台

## 1. 复用调研

- **Shared 契约**：复用 `packages/shared/src/api/creator-tools.ts` 的 `CreatorPolishTarget`（`'opening' | 'background'`）和 `CREATOR_POLISH_LABELS`。新增 `packages/shared/src/api/creator-polish-prompts.ts`（参照 `creator-status-bar-prompt` 和 `story-memory-prompt.ts`），作为两个托管 key、Zod schema 与默认完整提示词的单一真源。
- **Admin Client & CLI**：复用 `packages/admin-client/src/managedConfigTypes.ts` 的 `defineManagedConfig` 与 `GenericTextConfigEditor`。只需在 `managedConfigs.charactersAndGrowth.ts` 登记两项，网页后台、侧栏菜单、`mijing-admin` CLI 全部自动派生，无需自定义编辑器组件或新增 CLI 命令。
- **Database**：复用 `20261211_managed_config_key_validators.sql` 建立的表驱动校验架构，按 `docs/db/CONTRACT.md` §3.4 在 `admin.managed_config_keys` 幂等插入两行元数据，不修改 `admin.validate_managed_config_value`。
- **Backend**：复用 `packages/backend/src/platform/runtime-config.ts` 的 `fetchRuntimeConfigEntryStrict` 与 `observation.emit`，以及 `creator-polish.ts` 既有的 `Promise.all` 准备阶段和 `runPolishRace` 首字/断流竞速逻辑。

## 2. 最小充分方案

1. **为什么拆成 2 个自包含完整 System Prompt（而不是 3 段公共+模块）**：
   - 运营最主要的调优对象是「背景润色 prompt」，希望打开后直接看到发送给模型的完整 System Prompt 全文，所见即所得，避免改公共段时误伤开场白，或排查时要在两处配置间来回拼脑内文本。
   - 两个 key 均存 `app_core.runtime_config.text_value`，与 `creator_assistant_prompt`、`story_memory_prompt`、`creator_status_bar_prompt` 一致。
2. **Shared（`packages/shared/src/api/creator-polish-prompts.ts`）**：
   - `CREATOR_POLISH_BACKGROUND_PROMPT_KEY = 'creator_polish_background_prompt'`
   - `CREATOR_POLISH_OPENING_PROMPT_KEY = 'creator_polish_opening_prompt'`
   - `CREATOR_POLISH_PROMPT_KEYS`、`CREATOR_POLISH_PROMPT_MAX_CHARS = 20_000`、`CreatorPolishPromptSchema`
   - `DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT`、`DEFAULT_CREATOR_POLISH_OPENING_PROMPT`、`DEFAULT_CREATOR_POLISH_PROMPTS`
3. **Backend（`creator-polish-prompts.ts` + `creator-polish.ts`）**：
   - `resolveCreatorPolishSystemPrompt(target, callerSignal)`：按 `CREATOR_POLISH_PROMPT_KEYS[target]` 严格读取运营配置（5s 超时 + `callerSignal`），合法则返回运营版，未发布静默回退默认，读取异常或非法文本记录 `creator_polish.prompt.degraded`（`warn`）并回退默认。
   - `buildPolishMessages(target, draft, resolvedPresets = [], systemPrompt = DEFAULT_CREATOR_POLISH_PROMPTS[target])`：保持向后兼容签名，单测可直接校验默认提示词，运行时注入已解析的 `systemPrompt`。
   - `streamCreatorPolish` 中通过 `Promise.all([resolveCreatorPresets(...), resolveCreatorPolishSystemPrompt(...)])` 并行准备，不增加额外串行延迟；首发与兜底复用同一份 `body.messages`。
4. **Database Migration（`packages/shared/migrations/20261215_creator_polish_prompts.sql`）**：
   - 前置校验 `20261211_managed_config_key_validators.sql` 已执行；
   - 幂等登记 `creator_polish_background_prompt` 与 `creator_polish_opening_prompt`（`text`、`max_text_chars = 20000`、`validator = NULL`）；
   - 事务内对两个 key 分别完成合法、空白、JSON、超长、UTF-16 代理对边界自检。

### 拒绝的过度设计

- 不额外新增进程内缓存层：润色为低频作者操作，Prisma 主键直连查询与读取预设文件并行，耗时极低，且保证运营发布后下一秒立刻生效。
- 不给预设字段擅自增加 AI 润色入口：已与用户确认只做背景与开场白。

## 3. 可靠性与故障模型

- **超时**：读取运营配置限时 5 秒并跟随请求 `AbortSignal`；总润色请求仍受既有 180 秒信号和 8s/15s 首字竞速控制。
- **降级**：配置未发布、读库超时/报错或值非法均无缝回退至对应目标的 `DEFAULT_CREATOR_POLISH_PROMPTS[target]`，绝不阻断润色；异常/非法时发受控 `warn` 事件，不泄露任何提示词正文或用户草稿。
- **并发与取消**：每次润色只读取一次对应目标的提示词，首发、竞速兜底和断流重写全程共用同一版本，无版本漂移。

## 4. 演进与恢复

- **发布顺序兼容**：代码先于迁移上线时，未查到配置行会平滑回退带纯虚构声明的新版默认提示词；迁移在 TEST → 生产执行后，Admin 与 CLI 即刻开放草稿/发布/回滚。
- **回滚**：内容问题直接在 Admin/CLI 回滚发布历史；下线 key 时通过新迁移设置 `retired_at = now()` 并清空 `value_kind/max_text_chars/validator`、删除 `runtime_config` 行。
