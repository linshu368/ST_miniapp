# OpenRouter 余额低于阈值告警

## Goal

OpenRouter 账户余额降到 $20 或以下时，提前在飞书群发一条 P0 告警，不用等到调用返回 HTTP 402。现有 402 的 `quota_exhausted` 告警保持不变。

## Background

2026-12-01 OpenRouter 余额见底（剩 $0.36），08:30–08:50 有 6 次 402，原有告警是请求失败后才触发的被动告警，用户已受影响。本需求补一条主动预警。

## Requirements

- 每 5 分钟用生产 `LLM_API_KEY` 调 `GET /api/v1/credits`，余额 = `total_credits - total_usage`。
- 余额 ≤ $20（含等于）：发布 P0 firing 告警；持续低于阈值期间不重复发卡片（复用 `ops.alert_incidents` 状态机）。
- 余额 > $20：发布 healthy，发一张"已恢复"卡片。
- 查询失败/超时/响应异常：只记日志、跳过本轮，不改变事故状态（不误报也不误恢复）。
- 阈值硬编码为常量 $20。
- 现有 402 的 `quota_exhausted` 告警逻辑、卡片、fingerprint 不变；新告警用独立 `rule_id`/`fingerprint`。
- 新增回归测试文件，覆盖阈值穿越、恢复、查询失败跳过。

## Non-goals（本次不做）

- 多供应商（Surplus/Venice）通用余额监控
- 阈值做成后台可配置
- 余额趋势/耗尽时间预测
- 自动充值

## Acceptance Criteria

- [ ] 余额 ≤ $20 的第一轮产生一张 P0 firing 飞书卡片，卡片含当前余额与阈值
- [ ] 持续低于阈值的后续轮次不再产生新卡片
- [ ] 余额回升 > $20 后产生一张恢复卡片
- [ ] 查询失败的轮次不改变事故状态，且有 warn 日志
- [ ] 余额恰好 = $20 视为触发
- [ ] 402 的 `quota_exhausted` 告警行为不变（`provider-alerts.test.ts` 通过）
- [ ] `pnpm --filter backend typecheck`、相关测试、`pnpm lint:backend-logging`、`pnpm lint:complexity` 通过

## Android/iOS 性能 P95 门禁

- 受影响页面：无
- 受影响接口：无（仅后台定时任务，不新增 HTTP 路由，不在请求路径上）
- Android 页面加载 P95：不适用
- iOS 页面加载 P95：不适用
- 接口 P95：不适用
- 数据来源与观测窗口：不适用
- 发布后验证、无可见样本/低样本及不适用说明：后台 setInterval 任务，每 5 分钟一次对外 GET，不占用请求路径与共享连接池之外的资源；发布后验证以飞书卡片与 Railway 日志事件为准。

## Notes

- 这是 P0 告警链路，为避免阈值/恢复逻辑写错静默失效，按规划结论创建回归测试文件。
