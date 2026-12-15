# Packy / OneXModel 文本平台接入

2026-11-24 本地候选，未部署、未发布运营配置、未执行远端迁移。供应商账户与真实付费生成验收分别记录，不能由单元测试替代。

沿用 `model-providers` registry → runtime config → provider directory → 已有模型草稿/发布 → generation transport → `ops.llm_calls` / `ops.llm_cost_jobs`。平台标识为 `packy`、`onexmodel`，应用稳定模型 ID 和用户星尘计费规则沿用现有契约。原 OpenRouter/Venice/Surplus、Surplus 候选池与独立图片/视频/语音任务不切换。

## 凭证与本地连通性

服务端变量名见 `packages/backend/.env.example`。调用 Key、调用地址与管理系统令牌/地址/用户 ID 分开。按用户最新要求，OneXModel 统一使用 `ONEXM_*`，不兼容旧前缀；保留已部署的 `*_API_SECRET_USERT_ID` 拼写。地址只接受无 userinfo/query/hash 的 HTTPS 根地址或指定 `/v1`，禁止携带凭证跨重定向。

`PACKY_HTTPS_PROXY` / `ONEXM_HTTPS_PROXY` 复用 Venice 的可选本地 CONNECT 代理方式，覆盖该平台目录、推理、余额和日志请求。Railway 默认直连；代理值不进入源码、日志或浏览器。本机 `.env` 的 OneX 变量名已统一，值保持不变；该文件不提交。

2026-11-24 生产排障：Railway `production/stminiapp` 当时已定义旧前缀的五个变量，但真实目录刷新返回 HTTP500，关联日志在 `relay-provider-directory.ts:158` 的缺少调用 Key 分支结束，尚未请求上游。OAuth 仅能确认变量名，不能确认值非空；本机 CLI 未登录，未读取远端进程环境。数字开头的变量会被 Debian shell 入口过滤；用户选择统一改名，因此撤回启动命令调整，Docker 保持原样。Registry/runtime、环境示例及 Railway IaC 已统一为 `ONEXM_*`，无旧名别名；本次未写生产变量、未部署。发布前须将 API 的五个变量改为下列名字，保持原值，并同步独立余额 worker 的三个管理凭证引用；可选代理使用 `ONEXM_HTTPS_PROXY`，不把本机代理同步到 Railway。IaC 需显式应用，普通部署不会自动改名。对应代码与变量须配套发布，回滚也须成套恢复。发布后核验实际值完整、刷新目录、余额权限和模型渠道；缺管理凭证不能阻止推理。按用户要求未运行本地检查、测试或镜像构建。

```text
ONEXM_API_BASE_URL
ONEXM_API_KEY
ONEXM_API_SECRET_BASE
ONEXM_API_SECRET_KEY
ONEXM_API_SECRET_USERT_ID
```

早期 Packy 的 `gemini-slb` 分组返回空模型；最新现有 env 返回七个授权文本模型，`deepseek-v4-flash` 经 generation 出口返回 HTTP200、文本、DONE 与 usage。OneX 排障期间分组先后发生变化：原文本型号返回403/503，中途 `nano-banana(x1)` 只授权两个生图型号；用户再次调整分组后，最新聊天目录七个，`gemini-3.8-flash` 经相同 OpenAI-compatible generation 出口实测 HTTP200、文本、DONE、finish_reason=stop 与 usage。`gemini-3.1-pro-preview` 同轮仍503无可用渠道，不能把目录成功视为每个型号都可调用。本 agent 未修改 Key 或账户分组，未自动替换正式模型；受控发布优先选择上述已实测型号。成功证据仅覆盖这两个型号的上游调用，实际应用交付/结算仍需迁移后验收。

目录只接受 Key 授权 ID，并要求模型本身或公开目录提供 OpenAI chat/text 能力证据。`supported_endpoint_types=openai` 也会出现在生图模型上，因此显式非文本 input/output、非聊天类型及明确的生图/视频/embedding 等型号族先否决，公开兼容字段不得覆盖；支持文字输入、图片理解且文字输出的 vision-chat 保留。此修复已经复现的图片型号误入聊天目录，未引入图片生成引擎或额外路由。公开价格只作能力补充，平台倍率与显示的 `$` 不作为真实 USD；未知价格保持 `null`。两路读取并行、各自八秒，inflight 合并、十五分钟缓存、失败 stale；生成热路径不查询目录/管理接口。

## Admin 与 CLI

沿既有模型编辑器选平台、刷新、搜索、草稿、差异、CAS 发布及回滚。余额只读端点为 `GET /api/admin/model-providers/:provider/balance`，复用 Admin operator 鉴权；响应 private/no-store，内部成功结果缓存三十秒。账户余额不是调用 Key 的限额。缺凭证、超时、认证失败、HTML/坏 JSON 与合法零值分别处理。页面切换环境时丢弃旧环境迟到的余额结果。

请求统一放 `admin-client/modelProvidersApi.ts`；CLI 同步提供：

```sh
pnpm -s admin whoami --json
pnpm -s admin model-provider models packy --refresh --json
pnpm -s admin model-provider models onexmodel --refresh --json
pnpm -s admin model-provider balance onexmodel --refresh --json
pnpm -s admin config describe llm_relay_provider_config --json
```

以上 CLI 只操作生产；本次只实现命令，不执行生产发布。生产配置写入仍需先展示 diff，得到当次明确同意后再 publish。

新托管 key `llm_relay_provider_config` 只存非敏感策略，每平台独立配置 `quota_per_unit`、`cny_per_unit`、`usd_per_cny`、`conversion_version`、`conversion_source`、`monitor_enabled`、`low_balance_quota`。默认换算未知、监控关闭。USD 换算必须有完整单位与来源/版本；缺换算时保留原生 quota，不把平台额度当美元。配置不自动改用户星尘价格。

## 生成、用量与费用

复用现有 OpenAI-compatible `/chat/completions`、SSE/非流式、首字截止、取消、竞速、交付仲裁和固定报价恢复。新平台不发送 OpenRouter routing、Venice 专有参数或缓存字段；流式请求 usage。没有已验证的模型级思考参数时，不编造参数或改写已发布模型 ID；思考内容显示仍服从既有开关。已验证的唯一例外：packy 的 grok 系列无法关闭思考（`reasoning_effort: none` 被上游拒绝，`reasoning.enabled=false`、`thinking`、`enable_thinking` 实测无效），只能调强度，所以固定发 `reasoning_effort`：默认 `low`，用户手动开启深度思考时发 `medium`（12-15 实测每轮思考 token：low 约 85、不传约 150、medium 约 190、high 约 215）。

relay transport 在派发时确定调用 ID，代表 attempt 的 ID 保持一致；观察消费者实际读取的字节，不为补齐费用继续 drain 败方。所有终态保留已收到的 ID、HTTP 状态和 tokens，未知是 NULL、合法零是 0，缓存/思考为子项，不重复累加。usage 快照按 shared 白名单，仅存计数与账单摘要，上限 32 KiB，无聊天正文、Key、账户身份或原始管理响应。

`provider_account_ref` 是稳定的 provider/environment/account 哈希，Key 轮换不改变账单唯一约束；费用查询每次核验当前 Key 的管理 ID、账户、分组、请求 ID 与模型。Key 轮换后无法匹配旧 Key 的账单会保留不可获取，不冒认。调用记录或补查失败只告警，不影响交付或用户扣费。

费用补查复用既有成本 worker 和 `call_cost` 任务。数据库单语句 SKIP LOCKED 领取、180 秒租约，完成时在同一事务核验 owner/有效期；失去租约不能提交。每 call 最多八次、二十四小时，首次六十秒，指数退避加抖动；429 不即时重试。每轮每平台至多领取一项，日志最多五页、每页一百条，平台并发至多二。管理 GET 每次五秒，最多两次，仅网络/超时/5xx 重试；响应上限 1 MiB。任务容量与真实管理 API 分页/延迟仍需上线观察。

只有唯一精确账单才能写 `relay_invoice`，冻结原生 quota 与当时有依据的 USD 换算。重复、冲突、退款/冲正、无 ID、无权限、分页未穷尽均不按时间/模型接近认领；过窗终结 unavailable。唯一索引保护 provider/account/log ID。既有 OpenRouter 估算策略保持原状，新平台不会用其他平台价格或其他调用 tokens 补成本。

现有调用视图保留列与 ACL：旧平台 unavailable 的兼容口径不变，新平台未知 USD 保持 NULL，并通过已有 cost_pending 进入轮次未知标识。历史成本与用户钱包均不重算。

## 余额监控与日志

监控接入已有 payment-alert-monitor 的轮次 session 锁和 Publisher/outbox；四平台按两路并发执行。新策略默认关闭；低余额按原生 quota 阈值，平台独立 fingerprint，两次连续健康才恢复，失败/跳过清除健康计数且不发布 healthy。通知与业务结果隔离。IaC 仅准备同环境管理凭证引用，不部署，不同步本机代理。

目录、余额、成本 GET 与推理使用既有 observed fetch；成本轮次沿 `runObservedJob`，调用终态沿请求日志上下文。允许 provider、结果、稳定错误码、耗时、job_attempt 与已有业务/链路身份，不打印秘密、完整账户响应、日志行或聊天正文。错误用 `{ err }` 经现有安全投影；无新增日志库。

## 迁移、验证与恢复

2026-11-26 CI 修正：确认 `renamed-p7a-names` 的 13 处命中均来自本接入，两份 SQL 的 3 处旧 schema 回退及现有验证脚本的 10 处引用已移除。SQL 仅接受 `analytics.llm_call_costs`；脚本直接在当前 schema 建立夹具，只复用历史迁移的 SELECT 主体，不再重建旧 schema 或兼容视图。guard 规则与 allowlist 未改。原三布局验证是历史证据，当前验收仅为改名后的布局。

本轮 Supabase MCP 分别只读确认生产 `wbtsfzozlmurljvglhpn` 与 TEST `zoqelpfhurwehlvypryl`：当前两个成本视图存在、旧 schema 不存在，relay 真列、job 租约、provider CHECK 与有效唯一索引均已存在，调用成本视图已含 relay/未知 USD 守卫。这证明当前结构状态，不证明具体迁移的执行 checksum；未读取业务行或迁移账本内容。**此次按用户要求修正仓库源文件，已执行环境不得重跑这两份文件，也不得为消除 checksum 漂移覆盖账本或使用 force_rerun。** 修改前工作区与 Git 源码 SHA256 见任务 research 的 `20261126-legacy-guard-checksums.json`，需要恢复时按准确历史版本处理；本轮未执行远端 SQL，无需新增数据库对象或运行时代码。

对于尚未执行过的环境，顺序为 `20261124_relay_provider_cost_view.sql` → `20261124_relay_provider_expand.sql`，每文件独立检查、记账，并要求数据库已完成 p7 改名与收缩。两份文件此前按用户在 TEST 报错后的明确要求修正，初始失败版本 SHA256 保存在任务 research 中；其他历史迁移不改。SQL 只使用当前 `analytics` schema，保留视图 OID/owner/ACL/options/依赖，并处理 PG17 数字和布尔反解析差异。扩展在任何 DDL 前检查五个 TEST 函数原文 hash，只扩展唯一 provider/策略锚点，保留既有首字、恢复配置及钱包/交付逻辑。任一环境的函数 hash 漂移都停止；本轮只确认现有结构，未重新执行这些函数守卫。Backend/Admin/CLI 没有旧 schema 引用，生成出口无需另建适配路径。

第二份包含 `CREATE UNIQUE INDEX CONCURRENTLY`，应使用仓库单文件 psql migration workflow，不要把整个文件包在事务中执行。11-24 旧版本的三布局 PG17.5 WASM 结果保留为历史记录；11-26 当前版本只验证改名后的布局，覆盖重放、真实 TEST validator 模型发布、权限/视图选项与失败路径。本 agent 未执行远端迁移，现有远端结构见本节最新的只读采集记录。

若在 TEST SQL Editor 整份执行第二份出现 `25001: CREATE INDEX CONCURRENTLY cannot run inside a transaction block`，是多语句事务与并发索引冲突。当前版本按三次独立 Run 执行，每次成功后再继续：

1. 执行文件开头至 `$expand$;`（当前第 1–74 行），完成预检与列/约束扩展。
2. 仅执行下面这一个语句（当前第 77–78 行），不与其他语句或 BEGIN/COMMIT 一起运行：

```sql
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS llm_calls_relay_invoice_unique
  ON ops.llm_calls(provider,provider_account_ref,upstream_log_id)
  WHERE upstream_log_id IS NOT NULL;
```

3. 执行索引之后、从 `ALTER TABLE ops.llm_calls VALIDATE CONSTRAINT llm_calls_provider_check;` 至文件末尾（当前第 80 行起），完成验证、函数/策略登记与 schema reload。

行号随文件变化，以语句边界为准。正式迁移仍使用仓库 workflow 执行原文件并记账。2026-11-24 这次报错后的 TEST catalog 只读复核显示 relay/lease 列、invoice 索引、policy validator 均不存在，provider CHECK 仍为原三平台；不要据错误位置猜测已提交。未在远端代执行任何步骤。并发索引规则见 [PostgreSQL 17 文档](https://www.postgresql.org/docs/17/sql-createindex.html#SQL-CREATEINDEX-CONCURRENTLY)。

新增数据只在 `ops.llm_calls`（O、保留一百八十天）与 `ops.llm_cost_jobs`（J、跟随调用清理）。原生金额、单位、换算、账单身份为真列；lease 仅在 jobs。配置由 Admin 发布 RPC 权威写入，runtime-config 是唯一读取入口；新纯 validator 归 admin。没有新调用表或通用调度器。

本地命令：

```sh
pnpm -r typecheck
pnpm --filter @miniapp/shared test
pnpm --filter @miniapp/backend test
pnpm --filter @miniapp/admin-client test
pnpm --filter @miniapp/admin-cli test
pnpm --filter @miniapp/admin test
pnpm --filter @miniapp/frontend test
pnpm lint:imports
pnpm lint:complexity
pnpm lint:backend-logging
pnpm --filter @miniapp/backend logging:validate
pnpm lint:migrations
pnpm lint:db-contract
pnpm -r --if-present build
```

单测须在子进程中把本机可选凭证设为空字符串（Windows PowerShell 的空 env 赋值会删除变量，使 dotenv 再次加载真实值）。本次旧 DeepSeek 状态栏用例首次运行曾触达真实上游，随后改用显式 Node 子进程 env 隔离；不得把 mock 验证写成付费平台验收。

`node scripts/test-relay-provider-migration.mjs <external-pglite-module> renamed` 验证 PG17.5 WASM、当前 `analytics` 布局、非超级用户、重放、坏配置、账单唯一性、NULL/0、模型发布与匿名拒绝；第三个参数省略时同样使用 `renamed`。PGlite 不支持真实并发索引，因此 harness 仅移除 CONCURRENTLY 验证同一索引定义；独立 PG17 的多连接并发、锁和容量仍未验证。本轮 MCP 只读结构采集不属于迁移执行验收。早期真实 HTTP403 实测触发现有 TEST provider-alert 的事故/outbox 持久化；这不是迁移或运营配置发布，通知投递状态未核验。

发布门禁：逐环境采集最终 shape/hash/RLS/grant/index 与容量，真实 PG17 → TEST 验证两文件，Backend/worker/Admin/CLI/Frontend 兼容版本后，受控发布每平台一个模型，验证发送/重生成/断流、唯一账单和一次用户结算。Packy 分组资源、上游 header/body ID 与消费日志 ID 的实际关联、退款口径和真实付费账单仍需受控验收。按用户要求不做本地 UI 测试；建议后续复用 @chat/@roleplay 纳入选模/下架/重生成/失败恢复。Android、iOS 与接口真实 P95 基线无样本，保持 null，发布前后各连续二十四小时观察，不宣称性能达标。

回退优先禁用新平台目录、恢复正式配置、关闭新监控，停止新平台补查；保留扩展列、jobs 与调用/账单证据。有新 provider 历史后不收窄 enum/CHECK、不删除账单、不回退到不识别新 provider 的应用；数据库异常 forward-fix。没有迁移测试与真实账单证据时不可宣称已上线完成。

## apipaths（第 3 个平台，2026-12-02）

new-api 系中转站，只有调用 Key，**没有系统令牌**。因此：不实现 `*_API_SECRET_*`，余额探测返回 `not_configured`，不接余额监控；成本对账用调用 Key 自己的日志，不走管理接口（PR2）。

- 变量：`APIPATHS_API_KEY`、`APIPATHS_API_BASE_URL`（默认 `https://apipaths.com/v1`）。Key 只放 Railway 环境变量。
- 第二把 Key（2026-12-03）：目录模型可写 `key_slot: "secondary"`，该模型的首发改读 `APIPATHS_API_KEY_2`（其余模型和所有兜底仍读 `APIPATHS_API_KEY`）。目录只存槽位名，不存密钥；`secondary` 只允许 packy / onexmodel / apipaths，对外目录不下发。第二把 Key 没配时该模型直接报缺 Key，**不会回退到默认 Key**。两把 Key 共用同一个 `provider_account_ref`（取 base URL），所以日后做 PR2 成本对账时，必须同时拉两把 Key 各自的 `/api/log/token`，只查默认 Key 会漏掉 secondary 模型的账单；也没有给第二把 Key 加余额监控和目录同步。
- 多 Key 随机分桶（2026-12-07）：目录模型可写 `key_slot_buckets: ["default", "secondary"]`（与 `key_slot` 二选一，至少 2 个、不重复，同样只允许中转类供应商、不对外下发），每轮首发随机抽一把 Key。用途是同一时段对照同一平台不同分组（渠道）的表现：apipaths 的渠道由平台按「Key 所在分组 × 模型」分配，普通用户既不能列出渠道也不能指定渠道（实测「普通用户不支持指定渠道」），能动的只有 Key 绑哪个分组；实际走了哪个渠道看各 Key 日志的 `other.channel_info`。抽中的槽位记在 `st_chat_turns_total` 的 `key_slot` 标签上（没配槽位为 `default`），看板按它拆首发超时。分桶里每把 Key 都要能调该模型，否则抽中的那一半会直接报错转兜底。
- 目录：`GET {base}/models` 只给 id 与 `supported_endpoint_types`，无价格、无上下文长度；公开 `/api/pricing` 仅作能力补充，价格保持 NULL。
- 请求号：响应头 `x-oneapi-request-id`（流式与非流式都有）；体内 `id` 为 `chatcmpl-<同号>`。**不能读 `x-request-id`**（非流式下是另一个追踪号）。`request_id` 写入 `ops.llm_calls.request_id`，是日后与平台账单精确对账的唯一钥匙。
- 计价：平台以人民币显示，**500000 额度 = ¥1**，没有美元和积分概念；`quota_per_unit=500000`、`cny_per_unit=1`，`usd_per_cny` 由运营发布。换算没发布时成本对账整轮跳过、调用保持待补（不写出 USD 为空的「已知」成本）。
- 账户身份 `provider_account_ref` 取 base URL 的哈希，不含 Key，轮换 Key 不改变。
- `GET /api/log/token`（Bearer 调用 Key）只返回该 Key **最近 1000 条**日志（2026-12-09 实测，约 0.93 MiB、10–14s；`p`、`request_id`、时间参数都不认）；日志 `id` 是位置序号，不能当账单号，只能按 `request_id` 匹配。
- 成本对账（2026-12-09，`apipaths-call-costs.ts`，挂在 10 分钟一轮的 `llm_call_costs` 任务里）：每轮拉每把已配置 Key 的日志，按 `request_id` 精确匹配 24h 内待补的调用，写 `cost_source='relay_invoice'`、`cost_native_amount=quota`、`upstream_log_id=request_id`。派发 15 分钟后仍没有扣费记录、且所有 Key 的日志都拉到并覆盖派发时间的，记 0（`billing_detail.match='no_charge'`）；没有请求号的（没收到响应头，出字前取消平台不扣费）15 分钟后也记 0。拉不到或在日志窗口外的不判，24h 后标 `unavailable`；历史（2026-12-08 晚之前）未补。按当前量每把 Key 1000 条覆盖 14h 以上，若每把 Key 10 分钟超过 1000 条会漏，看 `llm.apipaths_call_costs_done` 的 `uncovered`。
- 迁移：`20261202_apipaths_provider_expand.sql`，先 TEST 再生产，再部署后端。已发布的 `llm_relay_provider_config` 没有 `apipaths` 键，读取按默认值处理。
