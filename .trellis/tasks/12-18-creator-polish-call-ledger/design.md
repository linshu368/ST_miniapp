# 设计

## 复用调研

- `costs/call-ledger.ts`（聊天台账）：绑 chat_history_id 和 attempt，不复用写入函数；只复用 `StreamEnd` 类型。
- `costs/panel-call-ledger.ts`（状态栏 / 记忆栏）：结构最接近，照它写 `costs/polish-call-ledger.ts`（不等待、5 秒写入超时、失败发 `polish_llm_call.record_failed` 观测事件）。没有合并成一个通用写入器：两者字段不同（panel_trigger vs task_run_id），合并要加分支参数，得不偿失。
- `costs/call-costs.ts` 补查任务：不分 lane，润色行天然被捡起；只扩展 `loadEstimateInputs` 的兄弟调用条件（chat_history_id 或 task_run_id 相同）。
- `costs/call-cost-rules.ts`：粗估只认 end_reason ∈ {cancelled, first_token_deadline}，润色写入时把竞速结局映射成这两个值（落败被取消 → cancelled；没出字就超时 → first_token_deadline），其余结局原样写。
- `creator-polish-race.ts` 的 `polishAttemptLogFields` 已有「哪一路是重写」的判定，抽成 `polishAttemptSlots` 供日志和台账共用。
- 迁移照 `20261126_panel_llm_calls.sql`：原文守卫、NOT VALID + 事务外 VALIDATE、部分索引 CONCURRENTLY、视图授权、尾检。

## 可靠性

- 写入在润色结束后、不在用户等待路径；单条 INSERT 5 秒超时；失败只丢这一次的成本行，不重试（观测数据）。
- 进程在润色中途退出：这次的行丢失，可接受。
- 迁移锁：改约束只短暂持 ACCESS EXCLUSIVE（lock_timeout 5s），VALIDATE 在事务外（SHARE UPDATE EXCLUSIVE，不挡读写）；ops.llm_calls 约 50 万行，加可空列是元数据操作。
- 容量：润色约 200 次/天、每次 1–3 行，可忽略。

## 发布顺序与回滚

1. 迁移：本机临时库 → TEST → 生产（生产需用户明文确认）。
2. 合并后端。后端先于迁移上线时只会写入失败、发观测事件，不影响润色。
3. 回滚：回滚后端即停止写入；约束与列保留（向前兼容）。确需清理：DELETE 润色 lane 行，恢复旧 panel_shape 约束与 lane 约束，DROP 视图、索引、列。
