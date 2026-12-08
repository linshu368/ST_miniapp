# 角色卡润色：加首字兜底与出字后擦掉重写

## 背景

润色（`POST /api/creator/polish`）目前只走 OpenRouter `x-ai/grok-4.5` 一路，首发超时、报错、拒答或写到一半断流时，用户只能看到报错或半截内容。

12-08 原计划首发同时换成 Surplus `gemini-4-hydrogen`，但实测：本账号只能用到 10 个报价（最高折扣约 22%，图中 Google AI Studio 90% 档对本 key 不可用），且该模型思考不可关闭，极短输入正文首字已 6.4–6.7s。用户选择先缩小范围（方向 C）：首发保持 grok-4.5，本次只上兜底与重写；Hydrogen 待账号设置查清后再切。

## 需求（用户 12-08 拍板）

- 首发：保持 OpenRouter `x-ai/grok-4.5`（与创作审核共用常量，本次不拆）。
- 兜底：OpenRouter `deepseek/deepseek-v4-flash`，整次润色最多兜底一次。
- 出字前：首发 8 秒内没出字、HTTP 报错、流内报错、`content_filter`、拒答 → 启动兜底；首发不取消，两路谁先出字用谁。
- 出字后：首发连续 5 秒没有新字、流内报错、断开 → 前端清空已显示内容，由兜底从头重写。兜底自己出问题不再兜底，按原有「未完整完成」处理。
- 拒答词池复用畅聊 `chat_recovery_config.refusal`（词表 + 检查前几个字），畅聊开关关着也照判；润色攒够检查字数再推给前端，拒答内容不让用户看到。
- 两端（Telegram / Web）一致生效。

## 本次不做

- 首发换 Hydrogen、做成运营可配、拆开审核常量。
- 润色计费、`ops.llm_calls` 台账、看板。
- 不新增数据库表/列。

## 验收标准

- backend / shared / frontend typecheck，creator-polish 相关测试通过；complexity、backend-logging 检查通过。
- 上线后 Railway 日志 `creator.polish.finished` 能按 `fallbackTrigger` 统计首字超时率、首发失败率、出字后重写率。
- 人工：润色正常一次；断网/超时场景可在本地用测试覆盖。
