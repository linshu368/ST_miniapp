# 执行计划：续章

## 1. 顺序

T1 → T2 → T3/T4（可并行）→ T5 → T6 → T7/T9 → T8 → T10 → T11 → T12 → T13。
契约（T6）定了再写前后端；迁移测试（T5）全绿再接后端。

## 2. 高风险文件与做法

- `can_use_character` / `can_discover_character`：每轮生成都调。替换前后对生产全部卡 × 抽样用户逐行比对结果一致（只读试跑，同 20261123 面板继承的做法）。
- `charge_llm_usage` / `refund_llm_usage_charge`：按锚点替换并核对 md5；新函数只在快照带 `share_reward` 时动作。
- `session_chat_history` 不改；隐藏判定只在续章会话的读路径里。
- 汇总读者排除种子：`rg -n "creator_test" packages/backend/src packages/shared/migrations` 逐个过。

## 3. TEST 验收（Railway development + TEST 库）

1. 准备：A 用户在一张公开创作卡上聊满 40 轮（可用 TEST 回放）、B 用户有余额。
2. A 发布：未换封面被拒；28 轮会话被拒；试聊会话被拒；正常发布后快照里 A 的名字全换成 `{{user}}`。
3. B 接手：只看到公开的 4 轮；AI 回复能引用隐藏部分的情节；改隐藏轮、从隐藏轮开分支被拒；对话列表里续章单独一张、看不到种子会话。
4. B 付费聊 3 轮：A 收到 15%、底卡作者收到 40%；B 退款一轮后两边冲回；A 拿奖励星尘去接 C 的续章不产生二次奖励。
5. B 自己再聊满 100 轮后能再分享；C 接手 B 的续章，A 不拿钱。
6. 撤回、底卡转私密、运营下架三种情形分别核对新接手与继续聊。
7. 文风偏好：采用后新增一套并生效、原来的还在、10 套上限；人设：只在续章、存进人设库后进库、上限 50。
8. 对账：`continuation_share_rewards` 发放额 = 对应 `wallet_ledger` 入账额；冲回同理；分成池水位不为负。
9. 测完删除测试数据。

## 4. 生产发布与核对

- 迁移执行后立即核对：新对象存在、函数 md5、`can_use` 抽样一致、无锁等待。
- 后端发布后：首字 P95、接口 P95（design §8）与发布前 7 天同口径对比；`continuation.operation` 日志字段齐全。
- 前端发布后真机核对：TG iOS / Android、Web、Android 客户端各走一遍分享 → 接手。
- 24 小时复查：对账平、种子会话不出现在统计、隐藏轮无泄露（抽查接口返回）。
- 停止条件见 design §6，触发即关 `chat.continuation_share`。

## 5. 命令

```bash
pnpm lint:migrations && pnpm lint:db-contract
bash scripts/test-continuations-migration.sh
pnpm --filter @miniapp/shared test
pnpm --filter @miniapp/backend typecheck && pnpm lint:backend-logging && pnpm lint:raw-sql
pnpm --filter @miniapp/frontend typecheck && pnpm lint:complexity
pnpm test:ui --grep @continuation
python .trellis/scripts/surface_policy_gate.py --task .trellis/tasks/12-22-chat-save-share
```
