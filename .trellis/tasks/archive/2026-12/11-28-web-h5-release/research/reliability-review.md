# Bug Analysis: 浏览器账号隔离与重复构建

## 1. Root Cause Category

- C / Change Propagation Failure：API/query/目录作用域已迁移，但 useChatEntry、useMemoryDraft 和评论提交 Map 仍直接取 Telegram ID，普通浏览器统一退回 local。聊天背景及本机图片持久化使用该作用域，会跨邮箱账户复用。
- E / Implicit Assumption：默认 next build 清理只影响产物。实际 Next 14 recursiveDelete 明确 stat 并递归目录链接；Windows standalone 的 pnpm junction 可指回原依赖。第二次构建后 Next impl/包清单及 Lightning CSS 等文件缺失，与 [上游已记录的问题](https://github.com/vercel/next.js/issues/82157) 一致。

## 2. Why Fixes Failed

1. 完整 frozen reinstall 只能恢复被删的文件，单次构建通过不能证明下次仍能构建。
2. 只检查 API 与 React Query 的账号 key 不足以覆盖聊天背景、IndexedDB、本地偏好与评论幂等缓存。
3. 手机测试直接 tap、期望底栏占满屏，以及要求首十二张之外绝无 tail 请求，不能原样代表无触屏的桌面鼠标和宽屏布局。

## 3. Prevention Mechanisms

- P0 已实现：背景/草稿/评论统一使用已确认的 accountScope；认证 gate 先验签再挂私人读者；切号换文档。新增 A→B→A 页面回归，验证第二账号不继承背景、第一账号回来仍保留。
- P0 已实现：build 包装器在 Windows 对固定、校验过的 standalone 路径使用 Node rm 清理链接，再调用原 CLI。Linux 入口行为不变，不修改 Next 依赖或升级整个框架。连续构建证据由 verification.md 记录。
- P1 已实现：相同 fixture 按 hasTouch 选择 tap/click，桌面检查居中限宽底栏；公共目录先验证有界首读，允许首屏容纳更多卡时加载 tail，继续验证个人批次迟到不能替换当前列表与返回位置。

## 4. Systematic Expansion

- 账号边界同时检查 local/session storage、IndexedDB、模块 Map、回执、图片、编辑器与支付链接。未知旧浏览器缓存不收编；已确认原 TG 数字 scope 保留兼容。
- 构建清理不能假设 junction 在产物内。固定路径、不跟随链接、重复构建，以及依赖包哨兵都属于恢复验证。
- UI 自动化既复用手机业务断言，也按输入设备和宽度调整物理交互断言；不为通过测试重开已退役产品功能。

## 5. Knowledge Capture

- 已更新 frontend API/state、testing/deployment 规范与 Web 运行说明。
- 已纳入 packages/ui-tests 的既有 fixture 和 @web-auth、@creator、@onboarding 回归。
- 真实设备、生产性能、上游邮件/支付及远端发布仍独立签收。
