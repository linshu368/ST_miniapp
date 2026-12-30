# PRD: 角色卡背景与开场白润色提示词接入运营平台并强化纯虚构声明

## 1. 背景与目标

1. 用户反馈角色卡润色（尤其是背景润色）的大模型在遇到稍带成熟/成人向、暗黑或高张力冲突的虚构题材时容易触发误拒答，需要彻底说明纯虚构创作环境。
2. 将角色卡润色的两个目标（**背景** `background` 与 **开场白** `opening`）的完整 System Prompt 分别接入运营平台托管配置，便于运营直接查看、微调、发布与回滚，无需发版改代码。

## 2. 需求与约束

1. **两个独立托管文本配置 key**：
   - `creator_polish_background_prompt`（角色卡背景润色 prompt）
   - `creator_polish_opening_prompt`（角色卡开场白润色 prompt）
   - 各自为完整自包含的纯文本 System Prompt（UTF-16 字符上限 `20000` 字），在运营平台可直接通读与调整全部规则，互不干扰。
2. **默认提示词强化纯虚构创作环境声明**：
   - 在背景润色和开场白润色的默认 System Prompt 开头彻底说明：当前是纯粹的架空虚构作品与成人向互动小说（角色卡）创作编辑环境；所有角色（一律设定为虚构成年人）、姓名、关系、世界观、冲突、暗黑元素与情欲张力均 100% 属于文学与戏剧创作，与现实生活中的任何真实人物、组织、事件或现实行为毫无关系，绝不构成现实行为建议或价值宣扬。
   - 明确要求模型以专业小说编辑/剧本架构师视角忠实扩写用户创作意图，不要因虚构题材带有成熟感情、情欲张力、暗黑冲突或反派设定而误判拒答、道德说教或自我审查式降级。
   - 完整保留既有高质量创作规范（背景至少 2500 字且不压缩长原稿、开场白默认 400—600 字、创作种子扩写、行为化细节、只输出目标字段正文、不输出选项/状态栏/记忆区等）。
3. **运营平台与数据库接入**：
   - 在 `packages/admin-client` 的「角色与大厅」分组通过 `defineManagedConfig` 单点登记两个 key，后台网页通用文本编辑器与 `mijing-admin` CLI 自动支持草稿、diff、发布与回滚。
   - 新增数据库迁移 `packages/shared/migrations/20261215_creator_polish_prompts.sql`，在 `admin.managed_config_keys` 幂等登记两个 key 并在事务内自检 `admin.validate_managed_config_value`。
4. **后端动态读取与安全回退**：
   - `streamCreatorPolish` 根据 `input.target` 与预设解析并行读取对应托管 key（5 秒独立超时 + 跟随请求取消信号），首发与兜底共用同一版 System Prompt。
   - 未发布时静默回退代码默认版；读取失败或校验非法时发 `creator_polish.prompt.degraded`（`warn`）观测事件并自动回退默认版，保证润色链路可用。
5. **范围边界**：
   - 与用户已确认：仅处理背景与开场白润色提示词，不动预设（破甲词）功能或静态内置预设模板；不改任何前端路由、页面或 UI 入口。

## 3. 验收标准

- [ ] `DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT` 与 `DEFAULT_CREATOR_POLISH_OPENING_PROMPT` 均通过 `CreatorPolishPromptSchema`，分别保留「至少2500字」与「400—600字」及彻底的纯虚构创作环境声明。
- [ ] `packages/admin-client` 登记 `creator_polish_background_prompt` 与 `creator_polish_opening_prompt`，Admin 导航、配置 Schema 与 admin-cli 测试通过。
- [ ] 后端 `streamCreatorPolish` 命中已发布配置时将运营版传给首发与兜底；未发布/读库失败/空白文本时自动回退对应目标的默认版。
- [ ] 迁移 `packages/shared/migrations/20261215_creator_polish_prompts.sql` 通过命名、DB 契约检查及事务内自检设计。
- [ ] 全量相关测试、`pnpm -r typecheck`、`pnpm --filter @miniapp/admin build`、`pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:migrations`、`pnpm lint:db-contract` 与 Trellis 门禁通过。
