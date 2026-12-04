# 聊天成本看板按平台区分

## 背景

付费档同时有 Surplus 与 OpenRouter 的 deepseek-v4.1-flash-1017（2026-11-27 起）。「聊天｜03 每次调用成本」按（付费/畅聊, 模型名）分组，`analytics.chat_turn_costs` 不存平台，看不出成本属于哪个平台；顶部「平台」筛选实为付费/畅聊。

## 需求（用户 11-27 定：区分一下）

- `analytics.chat_turn_costs` 加 `platform`（首发那一路的上游平台），刷新函数同步写，回填北京 11-20 起；
- 看板：原「平台」改名「栏目」；按模型表加「平台」列并按 栏目 · 平台 · 模型 分组；付费/畅聊走势图图例为「平台 · 模型」；口径说明补充。

## 约束

只加列（常量默认、只改元数据），加列与换函数先提交，回填单独事务；与后端无关；看板在生产迁移后改。

## 验收

`bash scripts/test-chat-cost-rollups-migration.sh` 通过；TEST → 生产执行成功，生产按平台汇总有 surplus/openrouter/venice；看板表与走势按平台分开。
