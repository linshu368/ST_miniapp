# Thinking Guides

Use these guides before implementation when the task crosses layers, repeats existing patterns, or changes data contracts.

## Available Guides

| Guide                                                         | When to use                                                                |
| ------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [Cross-Layer Thinking](./cross-layer-thinking-guide.md)       | Feature touches API, backend, frontend, database, or shared contracts      |
| [Code Reuse Thinking](./code-reuse-thinking-guide.md)         | You see repeated logic, new helpers, config changes, or duplicated parsing |
| [多端策略规划规范](./surface-policy-planning.md)              | 涉及页面、路由、TabBar、功能入口、认证或支付等用户可见功能                 |
| [AI玩法助手说明同步规范](./player-assistant-docs-planning.md) | 任务开工前确认是否需要同步补充相关功能说明到 AI玩法助手                    |
| [角色对话图片生成功能](./chat-image-generation-feature.md)    | 实现或评审角色回复的描述预览、异步出图、存储与成功后计费                   |

## Required Triggers

- All new/changed feature and bug-fix plans must complete the [logging integration planning gate](../backend/app/logging-integration-planning.md), including explicit reuse of existing logs.
- Every task must confirm with the user whether related feature instructions need to be added or updated in AI玩法助手 and complete the [player assistant docs planning gate](./player-assistant-docs-planning.md) before `task.py start`.
- Shared API contract changes.
- Fastify route plus frontend hook changes.
- Supabase migration or Prisma schema changes.
- Payment, billing, LLM generation, auth, or Telegram initData changes.
- Any schema/table/field/function deletion.
