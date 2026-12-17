# AI玩法助手说明同步规划规范（Player Assistant Docs Planning）

本文档定义了新任务开工前的 **AI玩法助手功能说明同步强门禁**、声明契约以及手册落位参考，确保新增或变更的玩家可见功能不会遗漏同步到 AI玩法助手知识库（《秘境玩家游玩手册》）。

## 1. AI 规划阶段必问项

任何新任务在写产品代码或执行 `task.py start` 之前，**AI 必须先向用户明确确认**：

1. **是否需要补充/更新到 AI玩法助手**：本次改动涉及的功能、入口、规则、端差异或排障步骤，是否需要同步补充或更新到 AI玩法助手（`packages/backend/src/features/player-assistant/manual/`）？
2. **若需要更新（`required`）**：落位到哪几篇手册文档（或 `assistant-system-prompt.md` / `manifest.json` / `assets/*.svg`），具体要补充或修改什么说明？
3. **若不需要更新（`not_applicable`）**：确认原因（例如纯后端重构、内部运维/CI、无玩家可见玩法或操作路径变化等）。

确认结果必须写入 `task.json.meta.player_assistant_docs`，且**无论 `required` 还是 `not_applicable`，都必须设置 `confirmed_with_user: true`**。未完成、仍为 `pending` 或 `confirmed_with_user` 非 `true` 时，`task.py start` 与 CI Quality Gate 会直接阻断。

## 2. `task.json.meta.player_assistant_docs` 契约

### 2.1 `required` 示例

```json
"player_assistant_docs": {
  "schema_version": 1,
  "mode": "required",
  "confirmed_with_user": true,
  "target_docs": [
    "packages/backend/src/features/player-assistant/manual/03-stardust-vip-and-free/vip-benefits.md",
    "packages/backend/src/features/player-assistant/manual/05-faq-and-support/index.md"
  ],
  "update_summary": "补充 VIP 月卡在 Telegram 端支付前的 VPN 节点提示说明，并同步高频自查问答",
  "notes": "随代码一同更新对应 Markdown 与 manifest.json 的 updated_at"
}
```

字段约束：

- `schema_version`: 必须为整数 `1`。
- `mode`: `"required"` 或 `"not_applicable"`；`"pending"` 会被 `task.py start` 与门禁脚本阻断。
- `confirmed_with_user`: 必须为布尔值 `true`。
- `target_docs`: 非空字符串数组，列出待新增或更新的手册文件/模块路径（无重复、禁止 `TBD` / `TODO` / `待定` 等占位词）。
- `update_summary`: 非空具体说明，写清本次要补充或修改的功能说明要点（禁止占位词）。
- `notes`: 可选字符串；填写时不可为空或占位词。

### 2.2 `not_applicable` 示例

```json
"player_assistant_docs": {
  "schema_version": 1,
  "mode": "not_applicable",
  "confirmed_with_user": true,
  "reason": "已与用户确认本次仅调整后端日志与 CI 脚本，不涉及玩家可见玩法、功能入口或操作说明变化"
}
```

### 2.3 门禁校验命令

```bash
python .trellis/scripts/player_assistant_docs_gate.py --task .trellis/tasks/<task-dir>
python .trellis/scripts/player_assistant_docs_gate.py --base origin/dev
```

## 3. AI玩法助手知识库落位参考

内置手册与提示词根目录：`packages/backend/src/features/player-assistant/manual/`（`manifest.json` 决定目录树与全量 RAG 上下文拼接顺序）：

| 目录 / 文件                      | 适用变更范围                                                                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `README.md`                      | 全站总览、新手 5 步导览、AI玩法助手服务边界说明                                                                                                           |
| `01-getting-started/`            | 新手快速上手、首条消息与互动入门                                                                                                                          |
| `02-chat-experience/`            | 聊天页核心体验：自定义抽屉、手写要求、回复风格/长度/模式、人设与补充设定、状态栏/记忆栏、语音/配图/纯净模式、模型档位、长期记忆、编辑/分支/会话、聊崩急救 |
| `03-stardust-vip-and-free/`      | 星尘充值、VIP 月卡权益、免费畅聊规则、每日签到、简介挂链、邀请好友、官方社群福利                                                                          |
| `04-site-exploration/`           | 发现大厅、心愿墙、作者主页、小说阅读、影像广场、写卡助手指路                                                                                              |
| `05-faq-and-support/index.md`    | 高频 Q&A、多端差异（TG / Web / Android）、支付网络/VPN/回跳排障、人工客服分流                                                                             |
| `assistant-system-prompt.md`     | AI玩法助手人设、回答边界、分流规则变更                                                                                                                    |
| `manifest.json` / `assets/*.svg` | 新增文档条目、更新 `updated_at` 或新增/调整 600px 手机竖屏 SVG 图解                                                                                       |

> 若新增文档或图片，务必同步登记到 `manifest.json`（`modules` / `assets`）并更新 `updated_at`；`packages/backend/src/features/player-assistant/manual-store.ts` 会自动按 `manifest.json` 装配目录与 RAG 知识库。
