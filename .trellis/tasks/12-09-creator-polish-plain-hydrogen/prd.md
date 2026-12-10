# 润色首发换 apipaths plain hydrogen，时限 23 秒，日志拍平

## Goal

在首发可用的前提下尽量让首发更快。apipaths 在 12-09 约 11 点下架了 `gemini-4-hydrogen-low`，之后润色首发全部 503，实际一直由兜底 deepseek 出结果。现在把首发换成同一分组（稳定快速，secondary key）下仍可调用的 plain `gemini-4-hydrogen`。

## Requirements

- `MODEL_ID` 改为 `gemini-4-hydrogen`，key 槽位（secondary）和兜底不变。
- 首发出字时限从 20s 放宽到 23s（用户 12-09 定），兜底窗口仍是 15s。
- `creator.polish.finished` 里的 `attempts` 是对象数组，会被 safe-log 丢弃。把它拍平成 `primary*` / `fallback*` / `rewrite*` 标量字段，否则线上看不到每一路的结果。

## Acceptance Criteria

- [x] 首发请求的模型是 `gemini-4-hydrogen`，时限常量为 23_000，单测覆盖 23s 起兜底。
- [x] 拍平后的字段经过 `safeLogRecord` 后保留下来（有单测）。
- [ ] 上线 24h 后在 Railway 统计 `creator.polish.finished` 的 winner、fallbackTrigger、primaryEnd 分布。

本机实测（真实提示词，24 次，正文首字门槛按完整出结果计）：14/24 完整，正文首字 P50 23.5s，23s 内出正文 6/24。失败主要是两张卡被 Google 内容拦截，这类失败在 6–22s 内返回，会立刻起兜底。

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
