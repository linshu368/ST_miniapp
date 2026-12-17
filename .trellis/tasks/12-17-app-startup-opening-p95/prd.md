# 系统冷启动与首屏打开P95优化

## Goal

TBD.

## Requirements

- TBD

## Acceptance Criteria

- [ ] TBD

## Android/iOS 性能 P95 门禁

- 受影响页面：TBD（不涉及时填“无”）
- 受影响接口：TBD（不涉及时填“无”）
- Android 页面加载 P95：基线 TBD ms / 目标 TBD ms
- iOS 页面加载 P95：基线 TBD ms / 目标 TBD ms
- 接口 P95：基线 TBD ms / 目标 TBD ms
- 数据来源与观测窗口：TBD
- 发布后验证、无可见样本/低样本及不适用说明：TBD

规划完成后同步填写 `task.json.meta.mobile_performance`：有影响使用 `required`，确实不影响移动端页面加载和接口性能时使用 `not_applicable` 并填写具体理由。门禁未完成时 `task.py start` 会阻断。

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- 日志接入验收：新增或修改功能必须评估现有日志的复用/补充，覆盖成功、失败、超时/中断和脱敏；不新增日志存储，告警默认关闭。
- 规划完成后填写 `task.json.meta.logging_integration`（事件、等级、字段、链路、失败路径、告警、验证）；纯文档/静态样式可 `not_applicable` 并写具体理由。缺失或 pending 时 start/CI 阻断。完整格式见 `.trellis/spec/backend/app/logging-integration-planning.md`。
- 多端策略归属门禁：凡涉及页面、功能入口、TabBar、认证或支付等用户可见功能，AI 规划阶段必须先向用户确认是各端共有（`shared_all`）、各端差异化（`per_surface_diff`）还是单端独立（`single_surface`），并同步填写 `task.json.meta.surface_policy`（含 `confirmed_with_user: true`）。纯后端/文档/工具任务可填 `not_applicable` 并写具体理由；未完成时 `task.py start` 阻断。完整格式见 `.trellis/spec/guides/surface-policy-planning.md`。
- For complex tasks, add `design.md` for technical design, `implement.md` for execution planning, and `task.md` for the executable task breakdown before `task.py start`.
