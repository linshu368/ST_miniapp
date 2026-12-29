# 设计：Web 登录续期

## 复用调研

- `app_core.auth_sessions`（registry 第 87 行，性质 S，owner backend/src/features/product-auth）：只存 Cookie 的 SHA256；`expires_at` 已是真列，续期就是改它，不加列、不建表。
- `app_core.read_product_session(text)`：现有全部有效性判断（未撤销、未过期、找回中、凭据版本、管理员、realm、Telegram 绑定）。续期先调用它，确保"读不出来的会话续不回来"，不复制判断逻辑。
- `app_core.issue_email_session` / `issue_telegram_session`：只把签发上限从 `now()+7 days 1 minute` 换成 `30 days 1 minute`。用"锚点恰好一处"原地替换（读 `pg_get_functiondef`，替换后 EXECUTE），函数体其余部分与生产保持逐字一致；生产定义 12-04 已核对与仓库一致。
- 后端 `authRpc`（5 秒超时、失败抛 503）、`digestSession`、`sessionCookie`、`readSessionCookie`、`observation.emit` 直接复用。
- 前端 `useProductSession`（`refetchOnWindowFocus`，staleTime 30s）已经在每次打开/回到 App 时调用 `GET /api/auth/session`，前端不用改。

## 数据库（`20261204_product_session_renewal.sql`，domain app_core）

坐标：app_core × S，权威写入模块 backend/src/features/product-auth，生命周期不变（终态保留 7 天，`prune_product_auth` 每小时清理）。

1. 约束：去掉 `auth_sessions_check`（`expires_at <= created_at + 7 days 1 minute`），换成 `auth_sessions_lifetime_check`：`expires_at > created_at AND expires_at <= created_at + interval '1 year 1 minute'`。表只有个位数行，校验瞬时完成；`lock_timeout 3s`。
2. 两个签发函数上限改为 30 天（锚点替换；已是 30 天则跳过，重跑无变化）。
3. 新函数 `app_core.renew_product_session(p_digest text, p_expires_at timestamptz) RETURNS timestamptz`：
   - 入参校验：digest 格式、`now() < p_expires_at <= now()+30 days 1 minute`，否则 22023。
   - `read_product_session(p_digest)` 读不出 → 返回 NULL。
   - `UPDATE ... SET expires_at = LEAST(p_expires_at, created_at + 1 year) WHERE digest=… AND revoked_at IS NULL AND expires_at > now() AND expires_at < 新值 - 1 day RETURNING expires_at`：顺延不足一天不写（一天最多写一次），一年封顶。返回新到期时间或 NULL。
   - SECURITY DEFINER、`search_path = pg_catalog`；REVOKE PUBLIC/anon/authenticated，GRANT service_role。
4. 表注释改为 30 天 / 一年。

## 后端

- `settings.ts`：`SESSION_TTL_SECONDS = 30 天`；`sessionCookie(value, clear, maxAgeSeconds?)`，续期时按库里返回的到期时间算 Max-Age（一年封顶时 Cookie 不会比库里活得久）。
- `repository.ts`：`renewProductSession(value)` → 调 RPC，返回新到期时间或 null；顺延成功 `observation.emit('auth.session.renewed', 'auth.product_session', { outcome: 'succeeded', method })`。
- `routes/product-auth.ts` `GET /api/auth/session`：鉴权通过且请求带产品 Cookie 时尝试续期；成功则下发 `Set-Cookie` 并在响应里带 `expiresAt`；失败只记 `request.log.warn({ event: 'auth.session.renew_failed', err })`，接口照常 200。

## 可靠性

- 超时：沿用 `authRpc` 5 秒；失败降级为"不续"，不影响鉴权结果。
- 并发：同一会话两个标签页同时续期，UPDATE 行锁串行，第二个因"不足一天"条件不写，返回 NULL，不下发 Cookie（浏览器里已有第一个的 Cookie）。幂等。
- 安全：续期不能复活已撤销/找回中的会话（先过 `read_product_session`，UPDATE 再带 `revoked_at IS NULL AND expires_at > now()`）。最长一年仍有上限。Cookie 属性不变（`__Host-`、HttpOnly、Secure、SameSite=Lax）。
- 容量：每个会话一天最多一次 UPDATE；表很小。

## 发布顺序与回滚

1. 迁移：TEST → 生产。只放宽约束、新增函数，旧后端（签 7 天、不续期）照常。
2. 发布后端（随 Web 进门第一步一起上线）。
3. 回滚：回退后端即可停止续期与 30 天签发；不收窄约束（已签发的 30 天会话会违反旧约束）。`renew_product_session` 可 DROP；签发上限可用同样的锚点替换改回 7 天。
