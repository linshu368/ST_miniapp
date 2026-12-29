# 准备阶段直连数据库（第二批：会话 / 开轮 / 上下文 / 观测）

## Goal

链路劣化或 Supabase REST 单独变慢时，付费对话准备阶段不再被拖慢。第一批（#1403，12-04）已把 settings 与 dispatch_gate 的只读读取改为 Prisma 直连；第二批把准备阶段剩下的关键路径调用也改为直连。

## 背景

- 第一批上线后正常时段 settings P50 172→151ms、P95 331→249ms，Prisma 等连接池超时（`pool_timeout`）为 0（约 90 万次操作）。
- 12-05 夜里准备阶段尾部又出现 1–1.8s 的 dispatch_gate P95。`supabase.rest_wait` 慢日志里最多的是 `begin_chat_generation_observation`（121 次），其次是会话与 chat_history 类读取。`pg_stat_statements` 显示这些调用在库里执行很快，慢在库外（Cloudflare 到 Supabase 源站，或 PostgREST 排队），改直连可以绕开。生产库已是 Small 2GB。

## Requirements

把付费对话准备阶段下列调用改为 Prisma 直连，行为与错误码不变：

1. 会话读取 `experience.chat_sessions`（`ChatSessionRepository.getSession`，route_setup）。
2. 开轮 RPC `experience.start_chat_history_turn_with_current_postprocess` 与重新生成 `..._regeneration_with_current_postprocess`（turn_open，带会话行锁）。
3. 上下文窗口读取 `experience.session_chat_display`（context）。
4. 角色卡 RPC `app_core.read_session_character_runtime`（context）。
5. `experience.begin_chat_generation_observation`（dispatch_gate 之前）。

约束：

- 函数内以 SQLSTATE 表达的业务判定原样保留：`55006` → `session_busy`、`P0002` → `session_not_found`、`P0404` → `character_not_found`、`P0001` + `MAIN_CREDITS_INSUFFICIENT` / `TOTAL_CREDITS_INSUFFICIENT` → 余额不足。
- 5s 上限、失败文案、返回形状不变；会话读取原来没有上限，补 5s。
- 不改数据库对象，不加迁移。

## 本次不做（用户 12-07 拍板暂缓）

- Surplus `prepare_surplusintelligence_call`：带重试与回读确认，先看本批上线后 `rest_wait` 里有没有它。
- 畅聊资格读取（注册时间、进群畅聊、运营延长、试用实验）：只影响免费模型，失败时放行。
- 直连失败回退 REST 的运行时开关：回滚用 Railway 回退版本。

## Acceptance Criteria

- [x] 5 类调用改为直连，typecheck / 后端测试 / lint:complexity / lint:backend-logging 通过。
- [x] 错误码转换有回归测试（实测的 Prisma 报错形状：55006、P0001 余额不足、P0404、超时/连接池失败）。
- [x] 生产只读对比：同一批真实会话上，会话读取、上下文窗口、角色卡 REST 与直连结果逐字段一致；写 RPC 在只读事务里 `EXPLAIN` 通过（签名与参数类型匹配）。
- [ ] 上线后 24h：各准备阶段 P50/P95 不劣化，`pool_timeout` 为 0，`supabase.rest_wait` 不再出现本批对象；开轮 `session_busy` / 余额不足等错误码分布与上线前一致。

## Android/iOS 性能 P95 门禁

- 受影响页面：无（不改前端）。
- 受影响接口：`POST /api/v1/conversations/:id/messages`、`POST /api/v1/conversations/:id/regenerate`。
- Android / iOS 页面加载 P95：不适用（页面不变）。
- 接口 P95：沿用第一批基线（服务端首字 P95 9209ms，2026-11-27 ~ 12-04 生产 7 天），目标不劣化；准备阶段各阶段 P50/P95 在上线前后 24h 对比。
- 发布后验证：Grafana 工程｜03「调用前各阶段」「Prisma 操作 P95」，Railway 搜 `supabase.rest_wait`。
