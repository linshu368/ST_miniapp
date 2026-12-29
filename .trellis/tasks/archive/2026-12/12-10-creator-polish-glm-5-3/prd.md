# 润色首发换 Surplus glm-5.3，时限 8 秒

## Goal

润色首发改用文本对话付费轻量档的 Surplus `glm-5.3`，首发首字时限按实测 P90 重新定。

## Requirements

- `MODEL_ID` 改为 `glm-5.3`，首发走 Surplus，思考按关发（`reasoning.effort=none`）。
- 派单读付费轻量档同一份「模型供应商路由」规则（`catalogSurplusRoute`），不另写一份。
- 首发出字时限 23s → 8s（用户 12-10 定）；兜底模型和 15s 兜底窗口不变。

## Acceptance Criteria

- [x] 首发请求的供应商、模型、思考和派单参数有单测；单测覆盖 8s 起兜底。
- [ ] 上线 24h 后在 Railway 统计 `creator.polish.finished` 的 winner、fallbackTrigger、primaryEnd 分布。

## 实测（12-10 晚，本机，真实提示词 48 次）

- 47 次全部写完、0 拒答、最长断字 1.6s；另 1 次是本机网络断开，没到 Surplus。
- 出字（过 40 字拒答检查）P50 3.7s、P90 6.2s、P95 6.7s、最慢 7.9s。
- 用 Surplus 侧约 28h、2229 次请求的首字节推算全天：P90 约 6.7s、P95 约 9s。8s 时预计约 6% 的润色会启动兜底。

## Android/iOS 性能 P95 门禁

- 受影响页面：无
- 受影响接口：POST /api/creator/polish（流式，耗时由模型决定，不属于页面加载门禁）
- Android 页面加载 P95：不适用
- iOS 页面加载 P95：不适用
- 接口 P95：不适用；用 creator.polish.finished 的 primaryFirstTokenMs 和前端 creator.polish.first_text 观测
- 数据来源与观测窗口：Railway 后端日志，上线后 24h
- 发布后验证、无可见样本/低样本及不适用说明：润色日调用量约几十次，样本少时按单条明细看

## Notes

- `MODEL_ID` 仍与 creator-review 共用；重新启用审核前必须拆开（沿用 12-08 的决定）。
