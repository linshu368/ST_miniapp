# 背景润色首发 grok/argon 1:1 分桶实验

## Goal

背景润色的首发按 1:1 随机分给 OpenRouter `x-ai/grok-4.20` 和 `google/gemini-4-argon`，拿到两边可对比的首发成功率和每次成本（用户 12-18 定）。

## Requirements

- 只在 `target = background` 时分桶：每次请求独立随机（不按用户），各 50%。兜底两桶相同（deepseek-v4-flash）。
- 开场白、建卡页状态栏不参与，继续用 `POLISH_MODELS`（grok-4.20）。
- argon 不许关思考（`enabled:false` 会 400），首发传 `reasoning: {effort:'minimal', exclude:true}`；这条规则与对话共用 generation-body 里的同一处判断，不复制。
- 两桶条件一致：首字 8s、出字后断字 5s 重写、总时限 180s（用户 12-18 定 180s 暂不为 argon 放宽）。
- 后端指标 `st_creator_polish_turns` / `st_creator_polish_calls` 的 `model` 标签记实际首发模型（现在固定记 POLISH_MODELS）。
- `creator.polish.finished` 日志加 `bucket`，每一路加 OpenRouter generation id（成本按 id 查，PR2 入库前用脚本查）。
- 前端 Faro 的润色测量带上桶：后端在响应头 `X-Creator-Polish-Bucket` 给出，前端读到后加 `polish_bucket` 标签。旧前端忽略该头，旧后端不发，前端就不带标签，前后端部署顺序无关。
- 看板 st-creator-polish 背景组按模型拆开。
- 停实验：把桶比例常量改为 0 发版（用户 12-18 定不做运营配置开关）。

## 不做（本 PR）

- 润色调用写进 `ops.llm_calls` + 成本视图（需迁移，用户 12-18 定拆成 PR2 紧接着做）。
- 调整时限、兜底模型、开场白与状态栏。

## Acceptance Criteria

- [ ] 背景润色约一半请求首发是 argon，日志 `bucket` 与 `primaryModel` 一致；argon 首发不出现 400 Reasoning is mandatory。
- [ ] 开场白与状态栏首发仍是 grok-4.20，不带桶头。
- [ ] 指标按 model 能分开两桶；日志带每一路 generation id。
- [ ] 前端 `st_creator_polish_*` 测量里背景润色带 `polish_bucket`。
- [ ] 上线 3 天后中期对比：P0 整体成功率 / 彻底失败率，P1 首发成功率 / 首发不可用率 / 兜底使用率，每次成本（首发+兜底+重写，含被取消的一路）。

## Android/iOS 性能 P95 门禁

不适用：不改页面加载与接口返回路径，只换背景润色首发模型和多一个响应头、一个遥测标签。

## Notes

- 已有数据（12-17 本机）：argon 背景 13/16 完整，写完 P50 112s、最长 151s；单次成本约 grok 的 4 倍。

## 变更（2026-12-21，用户定）

结束 argon 实验，1:1 分桶保留，对照模型换成 OpenRouter `google/gemini-4-hydrogen`，按付费旗舰档的方式调用：

- 思考关不掉：传 `effort: low` 并回传思考（与旗舰档同一处判断 `alwaysRevealsReasoning`）。
- 只对 hydrogen 首发：8 秒内开始思考就先不起兜底，正文最迟等 23 秒；8 秒内连思考都没有，照旧起兜底。grok 桶不变。
- 上游路由用运营配置 `llm_provider_routing_config` 里 hydrogen 那条（AI Studio 优先，Vertex 兜底），读不到就走默认路由。grok 与 deepseek 不带路由，和之前一致。
- 开场白、状态栏、兜底模型、旗舰档目录不动。

依据（12-21 本机，8 张成年草稿 × 线上背景提示词，24 次）：24/24 写完；思考首包最慢 7.1 秒；正文首字 P50 10.0 秒、最慢 15.1 秒，8 秒内出正文的只有 7 次；每次约 $0.044（grok $0.018）。没覆盖：之前在其他平台被内容拦截的卡。

验收：hydrogen 首发没有 400；两桶约 1:1；能按 model / bucket 分开看 P0、P1 指标与每次成本。回滚：`BACKGROUND_HYDROGEN_SHARE` 改 0。

## 变更（2026-12-23，用户定）

hydrogen 对 grok 首发成功率持平。1:1 分桶保留，grok 桶换成 OpenRouter `google/gemini-helium`，对比两个 Gemini 做首发；hydrogen 桶不变。

- helium 按旗舰档的方式调：关思考发 `effort: minimal`、不回传思考（`openRouterReasoning` 同一处判断），运营路由配置里没有 helium 的规则，走 OpenRouter 默认路由（与旗舰档一致）；首字照旧 8 秒内要出正文。旗舰档 12-22 实测首字 P50 1.5s、P90 5.0s。
- 开场白、建卡页状态栏仍是 grok；兜底、总时限不变。
- 停实验：`BACKGROUND_SPLIT_ENABLED` 改 false，背景回到 grok（桶名 grok，所以桶枚举保留 grok）。

验收：helium 首发没有 400；两桶约 1:1；能按 model / bucket 分开看 P0、P1 指标与每次成本。不做内容质量对比（润色正文服务端不留存）。
