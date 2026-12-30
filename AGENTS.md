<!-- TRELLIS:START -->

# Trellis 指南

这些说明是针对在本项目中工作的 AI 助手的。

本项目由 Trellis 管理。你需要的工作知识都在 `.trellis/` 目录下：

- `.trellis/workflow.md` — 开发阶段、何时创建任务、技能分配
- `.trellis/spec/` — 包和层级范围的编码指南
- `.trellis/workspace/` — 每位开发者的工作日志和会话记录
- `.trellis/tasks/` — 活跃和存档任务（`task.json`、`prd.md`、`design.md`、`implement.md`）

如果你的平台支持 Trellis 命令，优先使用它而不是手动操作。并不是每个平台都能使用所有命令。

如果你在使用 Cursor，Trellis 技能位于 `.cursor/skills/trellis-*`。

由 Trellis 管理。块外编辑会被保留；块内编辑可能会在未来的 `trellis update` 中被覆盖。

<!-- TRELLIS:END -->

## ST_miniapp Project Rules

### 1. 项目与规范入口

这是由 pnpm workspace 包组成的多应用项目（客服平台已拆到独立仓库 `linshu368/ST_cs_platform`，本仓库只保留 Bot 转发和 `/api/support/*` 代理）。开始工作前先读根 `README.md` 和 `docs/ARCHITECTURE.md`，再按改动范围读取：

- 业务细节：`docs/architecture/<业务>.md`（索引在 ARCHITECTURE §4.6）
- Frontend：`.trellis/spec/frontend/app/index.md`
- Backend：`.trellis/spec/backend/app/index.md`
- Admin：`.trellis/spec/admin/app/index.md`
- Shared contracts：`.trellis/spec/shared/contracts/index.md`
- Supabase/migrations：`.trellis/spec/database/supabase/index.md`
- **数据库落位（新表/新列/jsonb 键/配置 key/函数/外部读者）：`docs/db/CONTRACT.md` + `docs/db/registry.yaml`，动手前必读**
- 跨层设计：`.trellis/spec/guides/cross-layer-thinking-guide.md`
- A/B 实验（开、放量、判结果、收口）：`docs/experiments/README.md`；动实验前先跑一次 `pnpm exp:check`，有待收口的先告诉用户

若文档与实现冲突，先记录来源和差异，不得把推断写成当前事实。

### 2. Trellis 工作流

对于非琐碎的工作，使用 Trellis：

1. 在 `.trellis/tasks/` 下创建任务，命令为 `python ./.trellis/scripts/task.py create "<title>" --slug <slug>`。
2. 保持 `prd.md` 只关注需求、约束和验收标准。
3. 对于复杂任务，创建 `design.md` 写技术设计，`implement.md` 写执行计划，`task.md` 写可执行的任务分解，然后再执行 `task.py start`。
4. 在规划文档被审核完成并且任务移到 `in_progress` 之前，不要写产品代码。
5. 在派发子代理时，用 `implement.jsonl` 和 `check.jsonl` 列出相关的规范/研究文件。
6. 单点、低风险的小修复（不碰钱、迁移、接口契约）不建任务。上线时间、P95 基线这类收尾记录写进发布 PR，不为它单独开 PR。
7. 任务最后一次提交超过 14 天后由 `.github/workflows/trellis-archive.yml` 每天北京时间 04:00 自动归档（只挪目录，直接提交到 dev）；提前归档手动跑 `python3 ./.trellis/scripts/archive_stale.py --apply`（不带 `--apply` 只列出）。归档目录在 `.ignore` 里，查历史用 `rg -u <pattern> .trellis/tasks/archive`。

复杂任务在 `task.py start` 前必须通过以下规划门禁：

1. **复用调研**：列出检索过的组件、hooks、helpers、contracts、features/repositories 和数据库函数，并说明复用、扩展或不复用理由。
2. **可靠性设计**：基于真实故障模型评估超时、有限重试、幂等、并发、事务、降级、补偿、限流、容量和可观测性；不适用项也要说明。
3. **最小充分方案**：控制新文件、层级、状态源、公开 API 和依赖；说明拒绝的过度设计。禁止为假设中的未来需求建立通用框架。
4. **演进与恢复**：说明兼容、迁移/发布顺序、旧数据、灰度、停止条件、回滚或 forward-fix。
5. **可验证性**：`implement.md`/`task.md` 必须覆盖失败路径、consumer 校验、人工场景和可执行命令，而不只验证 happy path。
6. **Android/iOS 性能与 P95**：在 `task.json.meta.mobile_performance` 声明受影响页面与接口，分别记录 Android、iOS 页面加载 P95 与接口 P95 的基线、目标、数据来源、观测窗口和发布后验证；无样本不得补零或推测，不适用要写具体理由。不强制运行固定样本的本地性能测试，具体任务写明的验收要求照做。
7. **日志系统接入**：新增功能、功能修改及问题修复都要完成 `task.json.meta.logging_integration`：接入或复用位置、事件/operation、等级/结果、允许字段、链路关联、脱敏、失败路径、告警策略及验证。已有日志也要确认覆盖本次变化；只有纯文档、静态样式等不影响运行行为的任务可填带理由的 `not_applicable`。CI 校验本次变更触及的活动任务；字段与命令见 [日志接入规划规范](.trellis/spec/backend/app/logging-integration-planning.md)。
8. **多端策略归属**：涉及页面、路由、TabBar、功能入口、认证或支付的用户可见功能，规划时先向用户逐一确认 **Telegram、Web、Android 三端**是三端共有（`shared_all`）、各端差异化（`per_surface_diff`）还是单端独立（`single_surface`），以及非启用端表现与身份约束，写进 `task.json.meta.surface_policy`（`surfaces` 覆盖 `telegram` / `web` / `android` 且 `confirmed_with_user: true`）；纯后端/文档/工具任务可填带理由的 `not_applicable`。字段与新端接入清单见 [多端策略规划规范](.trellis/spec/guides/surface-policy-planning.md)。
9. **AI玩法助手说明同步**：任务开始前必须向用户确认是否需要补充或更新相关功能说明到 AI玩法助手（`packages/backend/src/features/player-assistant/manual/`），并将确认结果写入 `task.json.meta.player_assistant_docs`：需要更新填 `mode: "required"`（含 `confirmed_with_user: true`、`target_docs`、`update_summary`），不需要填 `mode: "not_applicable"`（含 `confirmed_with_user: true` 与具体 `reason`）。未确认或仍为 `pending` 时 `task.py start` 与 CI 阻断；字段与手册落位参考见 [AI玩法助手说明同步规划规范](.trellis/spec/guides/player-assistant-docs-planning.md)。

门禁 6–9 的声明缺失、为 `pending` 或不完整时，`task.py start` 必须阻断（门禁 6–7 对旧任务重新启动同样适用，门禁 8–9 对所有新建任务与 CI 触及的活动任务强制阻断）。

高可用、复用与简洁必须平衡：高可用不是堆组件，复用不是提前泛化，简洁不是省略安全、错误处理、日志、测试或恢复。冲突时先保证业务正确性与安全，再采用满足需求的最低复杂度。

### 3. 全局硬性规则

- 包管理器：`pnpm`；运行时：Node.js `>=22`。
- TypeScript 严格模式；不要添加 `any`。
- 运行时代码单文件不超过 500 行、单函数不超过 120 行（`pnpm lint:complexity`，CI 阻断新增超标以及存量超标继续变长）。改到基线里的超长文件/函数时顺手拆小，不要继续往里追加；拆小后运行 `node scripts/complexity-budget.mjs update` 收紧基线。定期复盘用 `pnpm complexity:report`。
- 外部数据契约必须在 `packages/shared/src/api/*` 中定义，然后才能被后端处理器或前端使用者使用。
- `frontend`、`backend` 和 `admin` 之间不能互相导入；跨应用调用使用 HTTP。
- 前端/管理端代码不能直接使用数据库行类型。
- Frontend 服务器数据必须通过 `src/lib/api/` 的 React Query hooks 获取；Admin 按其 spec 使用统一 helper/client。组件层不得散落直接 `fetch`。
- LLM 生成和计费必须通过 `packages/backend/src/features/generation/` 进行。
- 运行时配置必须通过 `packages/backend/src/platform/runtime-config.ts` 读取。
- 数据库迁移位于 `packages/shared/migrations/`，并且是手动执行的；生产环境的迁移需要先测试验证并附带回滚说明。
- 服务器日志使用现有的 pino 规范。原始错误要记录为 `{ err }`，而不是 `String(err)`。
- 服务端 route 使用 pino 记录允许的请求字段、结果摘要、耗时和链路上下文，以便 Railway 排障；禁止记录 token、密钥、完整 initData、支付私钥、个人敏感信息或大响应正文。
- 所有外部调用必须有明确超时；重试必须有限、仅用于可安全重试操作，并考虑退避/限流。关键写入需评估幂等和并发一致性。
- 对复杂方法、业务编排、非显然约束、关键状态转换和边界处理，尽量补充解释“为什么这样做”的必要且简洁注释；简单、直观、代码已能自解释的方法无需注释，不添加复述代码行为的注释。migration 文件头的 domain 等项目要求的结构化注释仍必须保留。
- 默认不因新增或修改代码自动创建测试文件。只有用户明确要求、审核后的规划或验收标准确认需要，或明确风险评估认定必须用回归测试锁定时才创建；安全、计费、并发、契约、迁移等专项测试要求仍需按相关 spec 评估和执行。
- 环境变量和 secret 不得写入源码、日志、URL、测试 fixture 或 Markdown；浏览器端 `NEXT_PUBLIC_*`/`VITE_*` 一律视为公开。
- 修改跨包契约后运行 shared 测试及所有消费者 typecheck；修改部署/环境/数据库行为时同步 README、架构和相关 spec。

### 4. 数据库与环境

- test 与 production 不保证同构，必须明确当前操作环境；不得用测试库结论代替生产实况。
- **数据库落位卡**（详见 `docs/db/CONTRACT.md`：§2 是现有骨架和常见需求怎么落，§7 是改已有结构的做法；每张表的现状见 `docs/db/registry.yaml`）：
  1. 每张表一组坐标：业务域（schema）× 数据性质。性质按顺序判定：M 钱 → O 观测 → J 任务 → D 派生 → C 配置 → S 状态 → E 实体。
  2. 新字段只有在性质、写入模块、写入时机、生命周期都相同且有读者时，才能加进现有表；否则建旁表（同主键）或子表。不往 `chat_history`、`users` 这类热表加附属列。
  3. 钱只进 `billing`：可计费动作在 `billing.usage_charges` 记一行，星尘变动在 `billing.wallet_ledger` 记一行，业务表只存 `*_charge_id` / `*_ledger_id`。
  4. 上游模型调用统一记 `ops.llm_calls`（新场景加 `lane` 值）。测速、事件、告警只进 `ops`，且只在要 SQL 聚合时建表；只为排障的写 pino 日志。租约、重试、退避只进 `*_jobs` 表。
  5. registry 里 `frozen` / `moving` 的表不加列。一次性 UI 标记写 `features.user_marks`，功能配置是一个 `<feature>_config` 托管 key，都不加列。
  6. jsonb 只用于 `*_snapshot`、`raw_*`、`*_detail`。要过滤、计费、分支判断的值必须是真列。新列不叫 `metadata`/`extra`/`data`。表名不带供应商名。函数不套 `*_before_*` 包装层。
  7. 外部系统只读 `cs_feed` / `analytics` 视图。产品请求路径不读 `ops` / `analytics`。
  8. 删列、删表、改名按"扩展 → 后端发布 → 收缩"三步走；迁移文件在任何环境执行过就不再修改；碰钱的改动前后跑按日对账。
  9. 建表、删表、搬表、加 jsonb 键，同一个 PR 更新 `registry.yaml`。CI 对违规给警告（`pnpm lint:db-contract`）；违反时 PR 描述必须写理由。
- 新建表、视图、物化视图或数据库函数前，在任务 PRD/design 中按 CONTRACT §3.2 记录坐标、权威写入模块、生命周期与保留期、跨域引用；归属未完成不得创建 migration，也不得把对象暂放 `public`。
- `packages/shared/migrations/` 是唯一 migration 源，不得创建 `supabase/migrations/` 平行来源或改写历史 migration。
- migration 一次执行一个文件，记录前后 shape、权限/RLS、关键读写、锁/容量和回滚。
- **数据库访问**：新代码直连——走 `packages/backend/src/lib/db.ts`（有 Prisma model 用 `prisma`，其余用 `queryRestShapedRows` / `callDbFunction`，表名写全限定名）；supabase-js 只用于 Storage。存量 `getDomainDb` 调用改到哪迁到哪，不单独做大迁移。原因：supabase-js 走的 REST 经过 Cloudflare，链路劣化时每次往返多约 0.3 秒。改动直连 SQL 必须跑 `pnpm lint:raw-sql`（禁止末尾分号、禁止无 `RETURNING` 的写语句进 `queryRestShapedRows`、禁止嵌套写 `WITH`、禁止 `callDbFunction` 自带前缀 `SELECT`），且不得仅靠 mock 单测代替真实 PostgreSQL 语法核验；路由层禁止用宽泛 `try/catch` 将数据库 5xx 异常吞成业务 4xx（如 409）。
- Supabase MCP 只允许在确认连接目标后执行只读结构采集；禁止读取业务行或将敏感导出提交 Git。

### 5. 运营平台操作（mijing-admin CLI）

- 操作生产运营平台（运营配置、角色卡与上架布局、公告、邀请、回复富文本规则）一律用仓库内的 CLI，不操作浏览器、不截图。说明见 `packages/admin-cli/README.md`，完整命令目录：`pnpm -s admin help --json`。
- AI 调用固定用 `pnpm -s admin <命令> --json`（仓库子目录用 `pnpm -s -w admin`），按 `error.code` 与退出码处理结果。
- 先 `whoami`；改之前用 `config describe` / `config get` 看现值，写入走 `draft set → diff → publish`，发布后再 `get` 复核。
- 写命令不带 `--yes` 只返回 `confirmation_required` 和差异。**生产写操作必须先把差异给用户看，得到用户在对话里的明确同意后才带 `--yes`**；一次同意只对应这一次改动。
- 登录免密：`pnpm -s admin login --email <白名单邮箱> --name <操作人> --json`（白名单在后端 `ADMIN_CLI_ALLOWED_EMAILS`）。遇到 `auth_required` 可直接重新登录；`setup_required` 需用户提供后端地址与 anon key。
- 遇到 `draft_exists`（别人有未发布草稿）、`conflict`（线上已变化）先告诉用户，不要自行加 `--replace-draft` 或重试。
- **运营平台加功能时同步 CLI**：新增/修改 managed config 只需在 `packages/admin-client` 用 `defineManagedConfig` 登记一处（schema、元数据、侧栏菜单自动派生，Admin 通用文本/JSON 编辑器与 CLI 自动支持；仅需专门可视化界面时才在 `admin` 的 `CUSTOM_CONFIG_EDITORS` 登记）；新增专用页面或新的 Admin RPC / `/api/admin/*` 接口时，调用代码放 `admin-client`，在 `packages/admin-cli/src/commands/` 补对应命令（写操作必须走 `ctx.confirm`），在 `packages/admin-cli/src/coverage.ts` 登记，并更新 `packages/admin-cli/README.md`。漏登记会让 admin-cli 的 typecheck/测试失败。

### 6. 验证与提交

- 页面验收复用 `packages/ui-tests`（见其 README）：`pnpm preview:ui` 看固定虚构场景，`pnpm test:ui --grep @chat`（或 `@profile` / `@roleplay` / `@image` 等）按改动范围复跑；新状态扩展已有 fixture，不另建临时 mock 后端或一次性浏览器脚本。模拟页面验收不能替代真实计费、供应商、支付和系统键盘验证。
- **较大功能主动提醒纳入本地验收**：新增完整用户流程、跨页面/接口联动或复杂状态与失败恢复时，在规划或收尾时主动提醒工程师把它加进 `packages/ui-tests`，简要列出建议场景、可复用流程和未覆盖部分；普通文案或样式调整复用已有流程。
- 无论是否创建测试文件，都必须运行适用的既有验证：本地至少跑受影响包的 typecheck、相关测试文件及适用的 lint 或人工回归；全量 typecheck、全部单测和生产构建以 PR 上的 `Quality Gate` 为准，本地不必重复全跑。页面测试只跑改到的 spec 文件。不能运行的检查必须说明原因和风险。
- **少开 PR**：每多一个 PR 就多一轮 CI、部署等待和核对。验收中发现的小问题推回原分支，不新开 PR；上线后发现的非紧急小问题攒到下一次发布。不需要 TEST 验收的改动（纯后端日志、文案、单点修复等）从最新 `main` 开分支直接发到 main，合入后同步回 dev；需要 TEST 真实数据或真机验收的仍先进 dev。生产故障和碰钱的问题照常立即修。
- bug 修复以及安全、计费、并发、契约、迁移等高风险改动，应在规划和风险评估中确认是否需要创建回归测试文件；未获确认时不得自动创建，但必须运行既有验证并记录可重复人工验证与剩余风险。
- commit 遵循仓库近期 Conventional Commit 风格（如 `feat:`、`fix:`、`docs:`、`chore:`），一个提交对应一个完整变更单元。
- 不自动 amend 或 push；不要把用户已有的无关修改混入提交。
- 普通改动由 PR 作者负责发布。确认 PR 只包含本次改动，且最新提交的 `Quality Gate` 和适用检查均已通过后，作者自行合并，无需等待另一名工程师批准或代合。
- 合入生产分支后，作者负责确认该版本已成功部署，并在线上核对本次改动的实际结果。发现异常时，由作者跟进修复或回滚。
- **Vercel 预览按需构建**（frontend / admin / web 三个项目共用 `scripts/vercel-ignore-build.sh`）：`main` 只在本项目依赖目录变化时构建，`sync/*` 不构建，其他分支（包括 `dev`）默认不构建。
  - 用户要预览（"出个预览""本次需要预览构建"）时：未提交的改动，在本次 push 的**最后一个**提交信息末尾加 `[preview:frontend]`（前端或网页版）、`[preview:admin]`（后台）或 `[preview]`（都有或拿不准）；已经 push 且没有新提交的，运行 `pnpm -s -w vercel:preview [frontend|admin]`。预览要连 Railway `pr-{n}` 后端，PR 需已打开。要更新 dev 站点，就在合入 `dev` 的 PR 标题里加同样的标记。推送后告诉用户预览的构建状态或链接。
  - 用户没提就不加标记；改了页面、看起来需要人工验收时，收尾问一句是否要预览。Vercel 检查显示 Canceled/跳过属正常，合并只看 `Quality Gate`；原因看构建日志的 `[ignore-build]` 行。给 frontend / admin 新增 workspace 依赖时同步改脚本里的 `WATCH`。
- 拉取/合并 upstream 时把上游代码视为只读；冲突解决保留上游行为，仅适配当前分支改动，除非用户明确授权改变上游逻辑。

在开始实现之前，先阅读 `.trellis/spec/` 中的相关规格，以及它们引用的源文档。
