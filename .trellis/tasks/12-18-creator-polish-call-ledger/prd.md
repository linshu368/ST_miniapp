# 润色调用写进 ops.llm_calls 与每次成本视图

## Goal

角色卡润色（开场白 / 背景）每一路上游调用记进 `ops.llm_calls`，由现有成本补查任务补上实际花费，Grafana 能按「每次润色」看成本，并按背景首发分桶（grok / argon）对比（用户 12-18 定，承接 PR #1684）。

## Requirements

- 新 lane：`polish_opening`、`polish_background`（照状态栏 / 记忆栏一个面板一个 lane 的先例）。
- 新列 `task_run_id uuid`：同一次润色的首发、兜底、重写共用，软引用，无对应表；润色 lane 必填，其他 lane 必须为空。
- 约束：`llm_calls_panel_shape_check` 换成 `llm_calls_lane_shape_check`，三类 lane 各自的形状（聊天必须有 chat_history_id；面板必须有 panel_trigger；润色必须有 task_run_id；后两类都没有 chat_history_id）。
- 写入：润色结束时每一路一行（成功、失败、落败被取消都记），不等待、失败只记观测事件，绝不影响润色。
- 成本：沿用 call-costs 任务（OpenRouter 按 generation id 查）。没有 generation id 的被取消调用，粗估时的输入 token 也从同一次润色的其他调用取。
- 视图 `analytics.creator_polish_run_costs`：每次润色一行（目标、首发模型 = 分桶、各路调用数、总成本、首发 / 兜底拆分、待补 / 缺失调用数），只授 service_role 与 first_token_metrics_reader。
- 日志 `creator.polish.finished` 加 `runId`，与库里 `task_run_id` 对得上。
- 看板 st-creator-polish 加每次成本面板（按首发模型）。

## 不做

- 建卡页状态栏的调用入库（另一条链路，不在本次实验范围）。
- 回填历史润色成本（之前没记 generation id）。

## 数据库落位（CONTRACT §3.1 / §3.2）

- `ops.llm_calls.task_run_id`：性质 O，与表同性质；写入模块 features/generation（新文件 costs/polish-call-ledger.ts，与 call-ledger / panel-call-ledger 同模块）；写入时机：行创建时一次写入；生命周期随表（retention 180 天）；读者：成本视图按它把同一次润色的各路调用聚成一行，call-costs 粗估取兄弟调用的输入 token。
- `analytics.creator_polish_run_costs`：坐标 analytics × D（派生视图），权威来源 ops.llm_calls，无独立生命周期；外部读者 Grafana（first_token_metrics_reader）；跨域引用无。

## Acceptance Criteria

- [ ] 迁移在本机临时库、TEST、生产各执行一次，重跑无副作用；聊天 / 面板旧行照常通过新约束。
- [ ] 上线后每次润色在 ops.llm_calls 有对应行，`task_run_id` 与日志 `runId` 一致。
- [ ] 20 分钟后成本补上（cost_source = openrouter_usage / estimated），视图每次润色一行、按首发模型能分开两桶。
- [ ] 聊天每轮成本视图（llm_call_costs / llm_turn_costs）与面板视图不出现润色行。

## Android/iOS 性能 P95 门禁

不适用：润色结束后异步写一行观测，不在用户等待路径上；不改页面与接口返回。
