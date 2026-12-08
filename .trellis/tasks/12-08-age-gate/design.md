# 设计

## 复用调研

- 确认记录：复用 `features.user_marks`（CONTRACT §2「看过、领过」一行一标记，不改表），新 key `age_gate.confirmed_v1` 在 `UserMarksRepository.USER_MARK_KEYS` 登记；写走现有 `touch_user_mark`（first_at 即首次确认时间，重复只加 count）。**无 migration、无新表**。协议换版就换 key（v2）。
- 注册时间：`getOrCreateDbUser` 已返回 `created_at`（Telegram 走身份缓存；产品会话由 `read_product_session` 返回 `users.created_at`），老用户判断不读库。
- 接口挂在 `routes/settings.ts` 里注册（同 `registerUserOnboardingRoute`），沿用 `requireProductAuth`；游客由中间件 403，前端不对游客发。
- 前端：React Query hook 放 `lib/api/age-gate.ts`；弹窗用 `@radix-ui/react-dialog` 原语（同 `ui/dialog`，自带焦点圈定与无障碍），卡片配色沿用进群/VIP 礼券弹窗的固定深色金色；关闭小程序用 SDK `miniApp.close`（新增 `closeTelegramMiniApp`，Web 构建的 SDK 替身补 `close`）。
- 协议页：两构建共用 `app/legal/*/page.tsx`（Web 路由表按文件自动生成）；返回沿用 `useTelegramBackButton` + 页头返回键。原文放 `components/legal/legal-text.ts`，自带极小的 Markdown 子集渲染，不引新依赖。

## 流程

1. 本机 `localStorage.st_age_gate = {v, user}`：有当前版本记录 → 不弹，不发请求。
2. 没有记录：
   - 有账号（Telegram / 邮箱）→ `GET /api/users/age-gate`：注册早于 2026-12-08 00:00（北京）→ 不弹；否则看标记。不弹的结果写回本机。
   - 网页游客 → 直接弹。
3. 点进入 → 本机记 `{v, user:null}` → 有账号就后台 `POST`，成功后本机记 `user=账号`。游客注册/登录后同一逻辑补记。
4. 读失败 → 这次不弹、不写本机，下次打开再问（前端常比后端先上线，旧后端 404 不能变成给老用户弹）；记失败 → 本机已放行，下次打开补记。

## 可靠性

- 两个接口都 5 秒超时、不重试；状态查询每设备最多一次，确认每账号一次，容量可忽略。
- `touch_user_mark` 是 upsert，重复/并发确认安全。
- 首屏不等接口：页面先照常渲染，接口回来再决定弹不弹。

## 最小方案 / 拒绝的做法

- 不建新表、不给老用户补"确认过"的假记录、不做后台开关、不改 `/api/auth/session` 热路径。
- 未满 18 岁不记任何状态（重开再问）。

## 发布与回滚

- 无迁移：dev → main 直接发；后端与两个前端项目同一 PR。前端先上线也安全：读失败不弹。验收要等后端部署完成。
- 回滚：revert PR；`user_marks` 里的 `age_gate.confirmed_v1` 行无害，保留。
- 核对：Railway 看 `age_gate.status` 日志；`st-miniapp-frontend` 与 `st-miniapp-web` 两个 Vercel 项目分别确认部署成功，抓线上包找「仅限 18 岁以上」。
