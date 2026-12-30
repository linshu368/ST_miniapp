<!-- TRELLIS:START -->

大任务用 Trellis 记录设计：任务在 `.trellis/tasks/`，流程见 `.trellis/workflow.md`，各包的坑和边界在 `.trellis/spec/`。

<!-- TRELLIS:END -->

## ST_miniapp 项目约定

这个仓库的代码几乎都由大模型写。这里只放两类内容：读代码看不出来的，和做错代价大的。其余自己读代码判断。文档和代码不一致时以代码为准，顺手把文档里那句改对或删掉。

### 1. 从哪看起

按改动范围挑着读，不用全读。

- 整体结构与边界：`docs/ARCHITECTURE.md`；某块业务当时为什么这样设计：`docs/architecture/<业务>.md`
- 各包踩过的坑：`.trellis/spec/` 下的 `frontend/app`、`backend/app`、`admin/app`、`shared/contracts`、`database/supabase`；跨端、跨层的改动看 `guides`
- 新表、新列、jsonb 键、配置 key、数据库函数、给外部读的视图：动手前读 `docs/db/CONTRACT.md`；再从精简版 `docs/db/registry-digest.md` 找到相关的表，用 `node scripts/db-registry.mjs show <表名或 schema> …` 看完整登记。数据库出错代价大，拿不准就多看几张，碰钱的把 `billing` 整个看一遍；`registry.yaml` 不用整份读
- A/B 实验：`docs/experiments/README.md`；动实验前先跑 `pnpm exp:check`，有待收口的先告诉用户
- 客服平台在独立仓库 `linshu368/ST_cs_platform`，这里只有 Bot 转发和 `/api/support/*` 代理

### 2. 怎么推进

- 小改动直接做。跨会话、或以后会有人问"当时为什么这样做"的大任务才建 Trellis 任务。
- 方向还没定的大任务，先和用户把方向谈清楚；方向定了就做到底，中间不逐步请批准。
- 设计写清背景、为什么选这个做法、放弃了什么。先找能复用的，再选能满足需求的最简单做法，不为假设中的需求搭框架。
- 灰度、兼容、回滚方案只在碰钱或数据迁移时要求。
- 用户可见功能默认 Telegram、Web、Android 三端都有；看出某一端应该不同时再问。
- 改了玩家能感知的规则（价格、入口、次数、玩法），收尾时提一句玩法助手手册要不要跟着改。手册在 `packages/backend/src/features/player-assistant/manual/`，改文档时同步 `manifest.json`。
- 性能任务写清基线、目标和上线后怎么看；其他任务不用写。没有样本就说没有，不补零、不推测。

**文档写什么**：只写有用、而且读代码看不出来的，比如用户拍板的取舍、否掉的方案、查了很久的根因、外部平台的怪行为。定下来的当时就按 `.trellis/spec/docs/process/index.md` 的模板记一条，和代码放同一个 PR；多数改动没有这种内容，就不用写。不写代码现状、会变的业务参数、日期流水和 PR 号。改代码让某句话不成立了，直接改掉或删掉，不留说明。

### 3. 代码约定

- `pnpm`，Node.js `>=22`，TypeScript 严格模式，不加 `any`。
- 运行时代码单文件不超过 500 行、单函数不超过 120 行（`pnpm lint:complexity`）。改到存量超长文件时顺手拆小，不继续往里加；拆完跑 `node scripts/complexity-budget.mjs update` 收紧基线。
- 对外数据形状先定义在 `packages/shared/src/api/*`，前后端再用。改了契约要跑 shared 测试和所有消费者的 typecheck。
- `frontend`、`backend`、`admin` 之间不互相 import，跨应用走 HTTP；前端和管理端不碰数据库行类型。
- 前端服务端数据走 `src/lib/api/` 的 React Query hooks，组件里不散落 `fetch`。
- 模型生成和计费走 `packages/backend/src/features/generation/`；运行时配置走 `packages/backend/src/platform/runtime-config.ts`。
- 已经收口成一条路的事由 `pnpm lint:legacy` 守着。命中时先改用现有出口，往白名单加文件要在 PR 里说明理由。
- 外部调用要有超时；重试要有限，而且只重试能安全重复的操作；关键写入考虑幂等和并发。
- 日志用现有 pino，错误记成 `{ err }`。不记 token、密钥、完整 initData、支付私钥、个人敏感信息和大段正文。
- 密钥不进源码、日志、URL、测试数据和 Markdown；`NEXT_PUBLIC_*`、`VITE_*` 一律当作公开。
- 注释写"为什么这样做"，不复述代码。

### 4. 数据库

- test 和 production 不保证同构，先确认当前连的是哪个环境；测试库的结论不能直接当生产事实。
- **落位**（细则在 `docs/db/CONTRACT.md`：§2 常见需求怎么落，§3.2 坐标怎么定，§7 改已有结构）：
  1. 每张表一组坐标：业务域（schema）× 数据性质。性质按顺序判定：M 钱 → O 观测 → J 任务 → D 派生 → C 配置 → S 状态 → E 实体。坐标没定不写迁移，也不暂放 `public`。
  2. 新字段只有在性质、写入模块、写入时机、生命周期都相同且有读者时才加进现有表，否则建旁表（同主键）或子表。不往 `chat_history`、`users` 这类热表加附属列。
  3. 钱只进 `billing`：可计费动作在 `billing.usage_charges` 记一行，星尘变动在 `billing.wallet_ledger` 记一行，业务表只存 `*_charge_id` / `*_ledger_id`。
  4. 上游模型调用统一记 `ops.llm_calls`（新场景加 `lane` 值）。测速、事件、告警只进 `ops`，且只在要 SQL 聚合时建表；只为排障的写日志。租约、重试、退避只进 `*_jobs` 表。
  5. registry 里 `frozen` / `moving` 的表不加列。一次性 UI 标记写 `features.user_marks`，功能配置是一个 `<feature>_config` 托管 key。
  6. jsonb 只用于 `*_snapshot`、`raw_*`、`*_detail`；要过滤、计费、分支判断的值必须是真列。新列不叫 `metadata`/`extra`/`data`，表名不带供应商名，函数不套 `*_before_*` 包装层。
  7. 外部系统只读 `cs_feed` / `analytics` 视图；产品请求路径不读 `ops` / `analytics`。
  8. 删列、删表、改名按"扩展 → 后端发布 → 收缩"三步走；碰钱的改动前后跑按日对账。
  9. 建表、删表、搬表、加 jsonb 键，同一个 PR 更新 `registry.yaml`，再跑 `node scripts/db-registry.mjs digest` 更新精简版。`pnpm lint:db-contract` 只给警告，违反时 PR 里写理由。
- `packages/shared/migrations/` 是唯一的迁移来源，一次执行一个文件，手动执行，先 test 后 production，写明怎么回滚。迁移文件在任何环境执行过就不再修改。
- 新代码直连数据库，走 `packages/backend/src/lib/db.ts`；supabase-js 只用于 Storage，存量调用改到哪迁到哪。改了直连 SQL 跑 `pnpm lint:raw-sql`，并在真实 PostgreSQL 上执行一次，mock 单测证明不了 SQL 是对的。
- Supabase MCP 只做只读的结构查询，不读业务行，敏感导出不进 Git。

### 5. 运营平台操作（mijing-admin CLI）

- 生产运营平台（运营配置、角色卡与上架布局、公告、邀请、富文本规则）一律用仓库里的 CLI，不操作浏览器。说明见 `packages/admin-cli/README.md`，命令目录 `pnpm -s admin help --json`。
- 固定用 `pnpm -s admin <命令> --json`（子目录里用 `pnpm -s -w admin`），按 `error.code` 与退出码处理结果。
- 先 `whoami`；改之前用 `config describe` / `config get` 看现值，写入走 `draft set → diff → publish`，发布后再 `get` 复核。
- 写命令不带 `--yes` 只返回差异。**生产写操作先把差异给用户看，得到明确同意后才带 `--yes`**；一次同意只对应这一次改动。
- 登录免密：`pnpm -s admin login --email <白名单邮箱> --name <操作人> --json`。遇到 `auth_required` 可直接重新登录；`setup_required` 需用户提供后端地址与 anon key。
- 遇到 `draft_exists`（别人有未发布草稿）、`conflict`（线上已变化）先告诉用户，不自行加 `--replace-draft` 或重试。
- 给运营平台加功能时同步 CLI：managed config 只在 `packages/admin-client` 用 `defineManagedConfig` 登记一处；新页面或新的管理接口，调用代码放 `admin-client`，在 `packages/admin-cli/src/commands/` 补命令（写操作走 `ctx.confirm`）并在 `coverage.ts` 登记。漏登记会让 admin-cli 的检查失败。

### 6. 验证

- 小改动：跑受影响包的 typecheck、相关测试和 lint。全量以 PR 上的 `Quality Gate` 为准，本地不重复全跑。
- **复杂任务**（跨页面或接口、状态与失败恢复、钱、并发、迁移）交付前在本地把完整链路跑通：
  - 用 `packages/ui-tests` 走主流程和主要失败路径（`pnpm test:ui --grep @chat` 等，看场景用 `pnpm preview:ui`）；没有合适的场景就补一个，扩展已有 fixture，不另起 mock 后端。
  - 碰数据库的在真实 PostgreSQL 上跑一遍，碰钱的再核对账目。
  - 真实计费、供应商、支付、系统键盘这些模拟不了，列出来说明怎么验。
- 要不要写测试由你判断：修 bug 优先留一个能复现它的回归测试，钱、并发、契约、迁移、安全一般应该有，不为凑数写。改版后已经过时的旧用例直接修或删。
- 跑不了的检查说明原因和风险，没验证的不说成已验证。

### 7. 提交与发布

- 提交信息用 Conventional Commit（`feat:`、`fix:` 等），不混入用户已有的无关修改，不 amend。推送、开 PR、合并按用户交代的范围做，已经说过要发布就不用逐次再问。
- 少开 PR：验收中发现的小问题推回原分支，上线后的非紧急小问题攒到下一次。不需要 TEST 真实数据或真机验收的，从最新 `main` 开分支直接进 main，合入后同步回 dev；需要的先进 dev。生产故障和碰钱的问题立即修。
- PR 只含本次改动且 `Quality Gate` 通过后，作者自行合并，并在线上核对实际结果；出问题由作者修复或回滚。
- **Vercel 预览默认不构建**（`scripts/vercel-ignore-build.sh`，显示 Canceled 属正常）。用户要预览时，在这次 push 的最后一个提交信息末尾加 `[preview:frontend]`、`[preview:admin]` 或 `[preview]`；已经推过的跑 `pnpm -s -w vercel:preview [frontend|admin]`。预览连的是 Railway `pr-{n}`，PR 要先打开；要更新 dev 站点就把标记加在合入 `dev` 的 PR 标题里。改了页面而用户没提预览，收尾问一句。给 frontend / admin 加 workspace 依赖时同步改脚本里的 `WATCH`。
- 合并 upstream 时上游代码只读，冲突保留上游行为，除非用户明确授权改。
