# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified

## Tasks

1. Done — `stores/chat-pure-mode-store.ts`：enabled（localStorage `st_miniapp_chat_pure_mode`）、summoned、hydrate/setEnabled/setSummoned；切换时记 `chat.pure_mode` 事件。
2. Done — `grafana-schema.ts` 登记事件与 `pure_mode` 枚举。
3. Done — 顶栏：开关按钮（收藏左边）；纯净时浮层 + 显隐过渡。
4. Done — 消息：列表/气泡 `pure` 属性；叫出手势；最后一条只留换一个；思考中只留呼吸点。
5. Done — 输入区：纯净时工具箱 + 回复偏好浮层；聚焦/发送收起。
6. Done — 状态面板：纯净未叫出时隐藏入口与提示，右边缘左滑打开。
7. Done — 对话页：hydrate、返回键、首次提示、卸载复位。

## 验证

- `pnpm --filter @miniapp/frontend typecheck` / `lint` / `test`
- `pnpm lint:complexity`
- `pnpm test:ui --grep @chat`（回归非纯净）
- `pnpm preview:ui` 手动：390×844、320×568 截图核对顶栏不溢出；纯净开/关、叫出/收起、点选项不误触、键盘开时点空白、生成中停止、换一个、状态面板滑出、返回键（脚本模拟）。
- 人工场景无法在模拟窗口覆盖：真机 Telegram 返回键、系统键盘，发布后真机抽查。
