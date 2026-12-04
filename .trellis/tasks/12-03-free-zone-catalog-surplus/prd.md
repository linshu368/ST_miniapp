# 目录畅聊板块支持 Surplus：glm-5、glm-5.3、gemini-3.1-flash-lite 挪入畅聊

## 背景

12-02、12-03 新上的付费模型调用量太少，看不出效果。要用畅聊的流量积累调用样本，作为优化依据。

## 需求

- 把 3 个付费模型挪到畅聊栏目（原档位里停用）：
  - apipaths `gemini-3.1-flash-lite`（目录展示名「gemini 3.8 flash」）
  - Surplus `glm-5`（展示名 GLM 5，标准档）
  - Surplus `glm-5.3`（展示名 GLM 5.3，旗舰档）
- 展示名沿用现有；`benchmark_tier` 取原档位；`first_token_timeout_ms` 保持 4000。
- 用户在畅聊选这些模型，和选付费时的调用策略完全一致：首发超时、总时限与兜底预留、兜底模型（OpenRouter 1017 + Together/crusoe）、出字后重写、Surplus 派单规则（模型供应商路由里的底线/价格带/屏蔽）。
- 只改变展示位置和计费口径（畅聊扣 0，记划线原价）。每人每日上限用畅聊全局值，不给单模型单独设。

## 本次不做

- 不改畅聊候选池的评估、探测、自动上下架，不改畅聊专用兜底和它的阈值。
- 不做 `key_slot` 透传：这 3 个模型线上都没配槽位。以后要给目录板块里的 apipaths 模型配第二把 key 再补。
- 不改前端。其余新模型（glm-5.3-flash、deepseek-v4-pro、gemini 3.7/3.6 flash）本次不挪。

## 验收标准

- shared 允许目录板块放 Surplus 模型；旧的拒绝用例改成接受。
- 目录来源的畅聊模型：兜底取目录的 `fallback_model_id` 与 providers，即使 `free_zone_config.fallback` 已配置；候选池来源行为不变。
- Surplus 的目录畅聊模型没有 `freeZone` 参数，派单按付费路径读「模型供应商路由」规则。
- typecheck、现有 free-zone 与 generation 测试通过，新增回归用例通过。
- 上线后：`ops.llm_calls` 里这 3 个模型 `lane='free_zone'` 的行，兜底是 OpenRouter 1017，首发等待 4000、总时限 6500、预留 3000，与付费同值。
