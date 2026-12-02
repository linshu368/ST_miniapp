# 接入 apipaths 中转平台：模型上下架与调用成本对账

## Goal

把 apipaths（https://apipaths.com ，new-api 系 OpenAI 兼容中转站）作为第 3 个中转平台（继 packy、onexmodel 之后）接入，运营能在 Admin 模型目录里刷新、挑选、发布和下架它的模型；上线后每次调用进 `ops.llm_calls`，能按请求号精确对上平台账单，在现有看板看到表现和成本。

## 已确认事实（2026-12-02 实测，只读 + 两次约 ¥0.000004 的真实调用）

- `GET {base}/v1/models` 带 key 返回 200，OpenAI 格式；只有 id、`supported_endpoint_types`，无价格、无上下文长度。base 必须是 `https://apipaths.com/v1`。
- `POST /v1/chat/completions` 流式 / 非流式均正常；流式需 `stream_options.include_usage` 才有末尾 usage。响应头 `x-oneapi-request-id`（响应体 `chatcmpl-<同一串>`）即平台请求号。
- `GET /api/log/token`（Bearer 调用 key）返回该 key 的消费日志，按时间倒序，含 `request_id`、`model_name`、`prompt_tokens`、`completion_tokens`、`quota`、`group`、`type`（观察到 2、5，含义未核实）、`other`（`cache_tokens`、`frt`、`group_ratio` 等）。**`request_id`、分页、时间参数均无效；返回条数上限未确认**（测试 key 共 250 条，两次调用后变 252，说明不是固定 250；每条约 1 KiB，上限若为 1000 则单次响应约 1 MiB，逼近框架 `readRelayJson` 的 1 MiB 默认上限）。**日志里的 `id` 是按位置重新编号的**（同一请求两次拉取 id 不同），不能当账单号，唯一钥匙只能是 `request_id`。两次测试调用的响应头请求号在日志中精确命中，`quota` 与「(输入 tokens×model_ratio + 输出 tokens×model_ratio×completion_ratio)×group_ratio」一致。
- 计价单位：账户以人民币显示（截图：余额 ¥8.49、历史消耗 ¥1.50；累计额度 752,960 ÷ 500,000 = 1.506），即 **500,000 额度 = ¥1**。平台没有美元和积分概念。
- 该 key 不限额（`unlimited_quota: true`），无可用余额接口（需系统访问令牌，未提供）。
- 框架现状：main 已含中转平台框架（目录/调用/成本补查/策略/迁移，见 `docs/relay-providers.md`、`.trellis/spec/backend/app/relay-providers.md`），平台名在 shared、runtime-config、directory、generation、SQL 函数/CHECK/视图中写死为 `packy`/`onexmodel`。

## Requirements

### R1：平台注册与凭证

- provider 标识 `apipaths`，标签 `apipaths`；环境变量 `APIPATHS_API_KEY`、`APIPATHS_API_BASE_URL`（默认 `https://apipaths.com/v1`）。密钥只进 Railway 环境变量，不进源码、日志、文档、测试夹具。
- 无管理令牌：不实现 `*_API_SECRET_*`，余额查询返回 `not_configured`，余额监控不接入。

### R2：Admin 目录与上下架

- 模型编辑器出现 apipaths 平台页；刷新拉 `/v1/models`，沿用 15 分钟缓存、8 秒超时、失败 stale、空列表空态。
- 目录只含 key 授权的文本聊天模型；明确的生图/视频/embedding/语音型号先否决（沿用框架口径）。价格未知保持空，不填 0、不把平台标价当 USD。
- 草稿 → 差异 → 发布 → 回滚走既有流程；下架后新请求不再走 apipaths。CLI `model-provider models|balance apipaths` 同步。

### R3：调用闭环

- 复用既有 OpenAI-compatible 出口（SSE/非流式、首字截止、取消、竞速、交付仲裁、固定报价恢复）；不发送 OpenRouter 路由、Venice 专有参数、缓存字段；流式请求 usage。
- 派发时记录平台请求号（响应头 `x-oneapi-request-id`）到 `ops.llm_calls.request_id`，作为成本对账唯一钥匙。

### R4：成本对账（PR2）

- 对 apipaths 用调用 key 的 `/api/log/token` 做精确对账：只有 `request_id` 唯一命中且模型一致才写账单；重复、冲突、日志窗口已滚过派发时间、type 异常一律不猜，终态 unavailable。`upstream_log_id` 存 `request_id`（日志 `id` 不稳定）。
- 该接口无过滤，每次都是整表下载：apipaths 采用批量补查（每轮一次下载、本地按 `request_id` 索引，一次结清多条待补调用），不沿用框架「每平台每轮至多 1～2 条」的逐条查询，否则吞吐远低于调用量。沿用既有租约、有限重试、24 小时上限。
- 账单以 `cost_native_amount`（额度，单位 `quota`）落库，保留未知=NULL、合法零=0。
- 美元换算按框架策略 `llm_relay_provider_config.apipaths`：`quota_per_unit=500000`、`cny_per_unit=1`；`usd_per_cny` 由运营发布（固定汇率，含版本与来源）。未发布时 `cost_usd` 为空、轮次成本显示未知，额度仍可见。

### R5：数据库迁移（PR1）

- 新增一份迁移（不改旧迁移），把 `apipaths` 加入：三张表的 provider CHECK、`validate_model_catalog_core`、`record_llm_call_metadata`、`select_chat_generation_delivery`、`list_chat_settlement_candidates`、`validate_llm_relay_provider_config`、`analytics.llm_call_costs` 的未知 USD 口径。采用锚点计数 + 幂等校验，不使用整函数 md5 守卫。

## Acceptance Criteria

- [ ] Admin 选 apipaths 刷新出模型；发布一个模型到某档位后，前端发送/重新生成真实走 apipaths，SSE 出字正常，一次用户结算；下架后不再走它。
- [ ] 该调用在 `ops.llm_calls` 有一行，`provider='apipaths'`，`request_id` 等于响应头请求号，tokens 与平台日志一致。
- [ ] 补查任务将该行 `cost_source='relay_invoice'`、`cost_native_amount` 与平台日志 `quota` 一致；发布汇率后 `cost_usd` 非空；窗口滚出或重复的样本终态 unavailable。
- [ ] 余额探测对 apipaths 为 `not_configured`，不影响 packy/onexmodel 监控轮次。
- [ ] 原 openrouter/venice/surplus/packy/onexmodel 行为与既有成本口径不变；`pnpm -r typecheck` 及受影响包既有测试通过。
- [ ] 迁移在 TEST 逐文件验证 shape/回滚后再进生产，生产迁移由用户手动执行。

## 范围外

余额监控与告警、平台侧 tps/frt 入库、图片/视频/语音、Surplus 式定制参数、自动选模或自动换分组、新增通用适配框架。

## Android/iOS 性能 P95 门禁

- 受影响页面：`/chat/[characterId]`（聊天详情与选模；仅当运营发布 apipaths 模型后，实际生成走新平台）。
- 受影响接口：`POST /api/v1/conversations/:id/messages`、`POST /api/v1/conversations/:id/regenerate`（首字时间取决于上游）、`GET /api/v1/models/config`（响应里新增 provider 取值，无新增 I/O）。
- Android 页面加载 P95：基线 无可见样本（null）/ 目标 2500 ms（计划上限，非实测）。
- iOS 页面加载 P95：基线 无可见样本（null）/ 目标 2500 ms（计划上限，非实测）。
- 接口 P95：基线 无可见样本（null）/ 目标：沿用既有首字截止与降级，不放宽。
- 数据来源与观测窗口：既有 Faro 就绪时间与 Backend pino 请求耗时，按 Android/iOS、provider 分组；发布前后各连续 24 小时，记录样本数。
- 发布后验证、无可见样本说明：无真实基线，不宣称性能达标；apipaths 首字表现以 `ops.llm_calls` 首字耗时与 `stream_end` 在看板按 provider 对比，低样本如实标注。生成热路径不新增目录/管理接口 I/O。

## Notes

- 日志接入：复用目录 `provider.directory`、调用台账、`llm.call_cost_lookup_completed`、`runObservedJob`；不新增日志存储，告警默认关闭。详见 `task.json.meta.logging_integration`。
- 设计与执行见 `design.md`、`implement.md`、`task.md`。
