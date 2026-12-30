# PRD: 状态栏 AI 生成提示词接入运营平台、强化纯虚构创作声明并放宽上限

## 1. 背景与目标

1. 用户反馈角色卡创作环节的大模型在遇到稍带成人向/冲突张力的题材时容易触发误拒答，需要彻底明确纯虚构作品创作环境，消除模型将虚构故事误判为现实内容或现实建议的顾虑。
2. 用户反馈状态栏项目数量太少（原硬上限 12 项、整套定义总长上限 3000 字），希望放宽上限并尊重创作者和玩家的显式意愿。
3. 将状态栏 AI 生成的 System Prompt 接入运营平台托管配置（`creator_status_bar_prompt`），便于运营随时迭代、灰度对比与回滚，无需发版改代码。

## 2. 需求与约束

1. **状态栏数量与长度上限**：
   - 状态栏总项目硬上限由 `12` 提升为 `25`（`STATUS_BAR_LIMITS.items = 25`）。
   - 整套状态栏定义总字数上限由 `3000` 提升为 `5000`（`STATUS_BAR_LIMITS.definitionMaxChars = 5000`）。
   - 配套 `STATUS_MAX_LINES` 由 `80` 提升为 `160`，防止 25 项（含重复分区和清单）在聊天态解析时被提前截断。
   - 同步更新创作手册与写卡助手默认提示词中的旧上限文案（12 项 / 3000 字 → 25 项 / 5000 字）。
2. **状态栏 AI 提示词优化**：
   - 在 System Prompt 开头彻底说明当前处于纯虚拟文艺作品与互动小说创作环境：所有角色（一律虚构成年人）、关系、世界观、事件与状态数值纯属虚构，与现实生活、真实人物或现实行为毫无关系；状态栏仅是游戏化的虚构叙事状态面板，不构成现实指导或价值评判；不因虚构作品含成人向暧昧、亲密、张力、冲突或暗黑元素而拒答、说教或降尺度。
   - 提示词明确建议默认 **5–12 项**，但以创作者与玩家的意愿为最高优先级：要求更多更丰富时按需展开，要求简洁时精简减少；同时显式写明 **硬上限最多 25 项、整套定义不超过 5000 字**，避免模型超限被打回。
3. **运营平台托管配置接入**：
   - 新增托管文本配置 key `creator_status_bar_prompt`（UTF-16 字符上限 20000，纯文本 `text_value`）。
   - 在 `packages/admin-client` 单点登记 `defineManagedConfig`，置于「角色与大厅」分组，后台网页通用文本编辑器与 `mijing-admin` CLI 自动支持草稿、diff、发布与回滚。
   - 新增数据库迁移 `packages/shared/migrations/20261215_creator_status_bar_prompt.sql`，在 `admin.managed_config_keys` 登记该 key 并事务内自检 `admin.validate_managed_config_value`。
   - 后端状态栏 AI（创作者建卡、玩家工具箱、运营批量生成共用）每次请求通过 `platform/runtime-config.ts` 读取已发布版本；未发布或读库超时/异常/内容非法时自动回退内置默认提示词 `DEFAULT_CREATOR_STATUS_BAR_PROMPT`，保证服务不中断。
4. **范围边界**：
   - 本任务仅处理状态栏 AI 生成（`creator_status_bar_prompt`）与状态栏上限放宽；角色卡润色（开场白/背景）与预设问题在下一任务单独处理。
   - 不改任何前端路由、TabBar 或功能入口（前端状态栏编辑器已动态消费 `STATUS_BAR_LIMITS.items`）。

## 3. 验收标准

- [ ] `STATUS_BAR_LIMITS.items === 25`、`STATUS_BAR_LIMITS.definitionMaxChars === 5000`、`STATUS_MAX_LINES === 160`，25 项以内可通过 `checkStatusBarTemplate`，26 项触发 `TOO_MANY_ITEMS`，超过 5000 字触发 `DEFINITION_TOO_LONG`。
- [ ] `DEFAULT_CREATOR_STATUS_BAR_PROMPT` 完整包含纯虚构创作环境声明、默认建议 5–12 项、以创作者/玩家意愿为准、最多 25 项 / 5000 字硬上限说明及原有 10 种样式/JSON 约束。
- [ ] `packages/admin-client` 登记 `creator_status_bar_prompt`，Admin 导航测试、配置 Schema 测试、admin-cli 覆盖率与安全测试全部通过。
- [ ] 后端 `creator-status-bar.ts` 读取 `creator_status_bar_prompt`：已发布时生效，未发布/读库报错/非法文本时回退默认值且不影响调用链路；单次调用只读一次配置，支持 caller AbortSignal 取消。
- [ ] 迁移文件 `packages/shared/migrations/20261215_creator_status_bar_prompt.sql` 通过命名、DB 契约及本地语法/幂等校验。
- [ ] 既有相关测试、`pnpm -r typecheck`、`pnpm --filter @miniapp/admin build`、`pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:migrations`、`pnpm lint:db-contract` 全部通过。
