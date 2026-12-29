# 准备阶段直连数据库（第一批：settings + dispatch_gate）

## Goal

链路劣化时，聊天准备阶段的耗时不再跟着变慢。做法是把准备阶段的数据库读取从 Supabase REST（经 Cloudflare）改为 Prisma 直连。第一批只改 settings 阶段和 dispatch_gate 等待的只读读取。

## 背景

- 12-02 21:00–01:30、12-03 约 23:15–01:15，Railway 新加坡 ↔ Cloudflare 链路两次劣化（每次往返多约 150ms）。聊天准备阶段 P50 从约 0.3s 涨到 1.6–3s，挤占了首字预算：首发被跳过（`budget_skipped`）、首字超时集中出现。
- 12-03 那次劣化时，各阶段 P50 和 Prisma 的表现：

  | 阶段                                                       | 劣化时 P50           | 平时 P50   |
  | ---------------------------------------------------------- | -------------------- | ---------- |
  | settings                                                   | 1.02s                | 0.2s       |
  | dispatch_gate                                              | 0.96s                | 0.05s      |
  | context / turn_open / route_setup                          | 0.3–0.36s            | 0.05–0.08s |
  | Prisma 操作（直连 Supavisor，AWS 新加坡，不经 Cloudflare） | 17–22ms（P90 ≤52ms） | 约 17ms    |

- 盘点结果：准备阶段约 20 次读写全部走 supabase-js（PostgREST，`*.supabase.co` 位于 Cloudflare 之后），分成约 7–8 波先后执行，劣化时每一波多出约 0.3s。
- #1374（12-03）的出站连接保活只消除了建连等待，每次请求的往返变慢没有解决。延长首字时限保住了兜底，但首发仍然会输。

## Requirements

第一批把下面这些只读读取改为 Prisma 直连：

1. 运行时配置 `app_core.runtime_config` 的三个读取入口（单 key、strict、批量）。全站读配置都会走直连。
2. 用户生成偏好 `app_core.user_preferences`。
3. 用户昵称 `app_core.users`。
4. 角色设定 RPC `app_core.get_character_prompt_settings`。
5. 残留生成中回复检查 `experience.chat_history`。只改查询这一步，命中后的认领和收尾写入仍走原路径（极少发生）。
6. VIP 会员 `billing.vip_memberships`，以及用户标记 `features.user_marks` 的读取。
7. 角色卡作者 `app_core.character_creations`。
8. 钱包余额 `billing.user_wallets`（`findByUserId`）。

约束：

- 返回给调用方的数据形状与 REST 完全一致：timestamptz 为 ISO 字符串、numeric 为 number、jsonb 为对象。调用方的映射逻辑不改。
- 超时与失败语义不变：原来 5s 超时就抛错的仍是 5s 抛错，原来失败降级的（配置读取）仍降级，错误信息文案保持不变。
- 不改表结构、不新增配置项、不改前端和接口契约。
- 不碰写入和带锁 RPC：开轮、观测、计费准入留到第二批。

## Acceptance Criteria

- [ ] 上面 8 处读取在生产环境走 Prisma（`st_prisma_operation_duration_seconds` 出现对应 raw/model 操作，REST 慢请求日志 `supabase.rest_wait` 中不再出现这些对象）。
- [ ] 正常时段 settings 阶段 P50/P95 不劣化（基线：上线前 24h 的「调用前各阶段」面板值）；dispatch_gate 不劣化。
- [ ] Prisma 操作 P95 不劣化，无 `pool_timeout`。
- [ ] 既有测试、typecheck、lint 全部通过。
- [ ] 下一次链路劣化时，settings、dispatch_gate 两个阶段的 P50 增量明显小于 12-03 那次（≈1s）。此项是事后验收。

## Android/iOS 性能 P95 门禁

- 受影响页面：无（不改前端）。
- 受影响接口：`POST /api/v1/conversations/:id/messages`、`POST /api/v1/conversations/:id/regenerate`。运行时配置改为直连后，其他读配置的接口也会受益，行为不变。
- Android / iOS 页面加载 P95：不适用（不改页面与资源）。
- 接口 P95：用服务端首字 P95 代表，基线 9209ms（7 天）/ 目标不劣化（≤9209ms）。
- 数据来源与观测窗口：Grafana `st_chat_server_first_token_seconds`，2026-11-27 ~ 2026-12-04；辅助看 `st_generation_pre_dispatch_stage_seconds` 各阶段。
- 发布后验证：上线后 24h 对比各阶段 P50/P95 与 Prisma P95。链路劣化无法预约，效果在下一次事件中验证。

## Notes

- 第二批（另开任务）：会话读取、开轮 RPC、观测 RPC、上下文与角色卡读取、畅聊资格读取、剧情记忆读取。
