# 秘境账号邮件与 Resend SMTP

2026-11-29 最新发布：已同步13模板及新站根回跳 `https://stmini.new.tg/`，发件人保持 `noreply@stmini.new.tg`，官方SMTP host/port/user回读正确。Web新版三行验证码表单已发布，覆盖下文“本轮未同步远端模板”的历史状态。以后plan/apply须显式设置 `WEB_ORIGIN=https://stmini.new.tg`，本地私密文件可能仍保留旧Vercel地址；旧/Admin白名单保留。未主动发送真实邮件，实际收件另行验证，详见 `docs/web-h5-release.md`。

2026-11-29 发件域更新：用户确认Resend域名已验证后，TEST Auth的smtp_admin_email已切为noreply@stmini.new.tg并回读一致；SMTP凭据、13类模板、Site URL和回跳白名单保持。Railway pr-1273的RESEND_FROM_EMAIL镜像已保存，skipDeploys=true，下次部署载入；实际发信由Supabase SMTP即时使用新配置。未发送真实验收邮件。stmini.new.tg的HTTP返回Vercel DEPLOYMENT_NOT_FOUND，主站绑定仍未完成，邮件回跳继续保留现有Vercel根地址。

2026-11-29 三入口本地模板：confirmation指向/auth/register，recovery指向/auth/forgot，按三行表单说明用途和操作；其他消费者仍保留ConfirmationURL。先发布兼容Backend，再同步模板并发布Web，避免旧页面与新邮件指引不匹配。本轮未同步远端模板。TEST Auth日志已确认SMTP550为resend.dev收件人限制，用户选择继续测试发件人；只有Resend账号自身邮箱可测试收件。SMTP AUTH 235不代表任意收件地址可用。

适用当前 TEST Supabase 项目。沿用 Supabase Auth 生成/校验验证码，不在 Backend 增加第二套验证码或邮件 SDK。`catalog.json` 是 6 类认证与 7 类安全通知文案的单一来源，`layout.html` 是共用邮件外壳。模板包含邮件用途、操作说明、非本人操作提示及账号服务标识，不在主题中展示验证码。

## 配置入口

复制 `ops/env/auth-email.env.example` 到已忽略的 `scripts/.env.resend.local`。Node >=22，仓库根运行。管理凭据只进入私密文件，不能贴聊天、提交 Git 或作为命令参数。

- `SUPABASE_ACCESS_TOKEN`：有 TEST 项目管理权限的 Supabase Management token；不是 service_role key。
- `RESEND_API_KEY`：Resend 发信密钥。为空时仅从本地 `1.ts` 解析 `new Resend('…')` 的字面值，不 import/执行该文件。
- `RESEND_FROM_EMAIL`：默认 `onboarding@resend.dev`，以后改为已验证域名的发件邮箱并重新 apply，即可更新发件人；不需要修改产品代码或重新发布前端。
- `RESEND_SENDER_NAME`：默认“秘境账号服务”。
- `WEB_ORIGIN`：精确 HTTPS Origin，不带末尾斜杠或页面路径。

`resend.dev` 是用户选择的测试发件人，只允许发给 Resend 账户自己的收件地址，不能据此签收全体注册用户可用。发件域名与收件人权限由 Resend 执行。不要把这里的变量复制到前端；它们由配置同步工具读取，Supabase 使用同步后的 SMTP 发信，Railway 不直接消费这些凭据。

按用户要求，pr-1273 主 API 已同步 RESEND_API_KEY、RESEND_FROM_EMAIL、RESEND_SENDER_NAME 作为部署运维配置镜像，IaC 保留清单与服务端示例同行维护。SUPABASE_ACCESS_TOKEN 不复制到 Railway。以后替换发件人时保持私密配置与 Railway 镜像一致，再运行本工具同步 Supabase；只修改 Railway 变量不会自动修改 Supabase SMTP，也不需要给业务启动流程增加管理 token。

## 预览、检查和同步

```powershell
node ops/auth-email/sync.mjs --preview
node --test ops/auth-email/sync.test.mjs
node ops/auth-email/sync.mjs --plan
node ops/auth-email/sync.mjs --apply
```

preview 完全离线，输出 `output/auth-email/index.html` 及 13 类虚构邮件，注册/恢复另有链接调用方示例。不会发送邮件、创建会话或验证账号。plan 只读取 Auth 管理配置，输出将变更的字段名；不输出凭据、现有正文或完整配置。工具拒绝任何非固定 TEST 目标，不能用于生产。

apply 设置官方 Resend SMTP（465）、发件人和 13 类主题/正文，将可信 Web 根地址登记为 Site URL/精确 Redirect URL，并保留已有 Admin 与其他允许地址。邮件额度低于 30/h 时调整为 30/h；现有更高额度保持。此值仍受 Resend 套餐/日额度限制，不会自动升级套餐。所有认证策略和安全通知的 enabled 开关保持原值，模板存在不代表新增通知已开启。

写入前再次读取本次字段，发现漂移则停止。管理 API 无原子 CAS，这个检查不能消除两个作者最后时刻并发写入的风险，因此应避免同时编辑同一 Auth 配置。PATCH 只执行一次、有 10 秒期限；超时仅做一次只读诊断，不自动重发 PATCH。写后核对非密钥字段及全部模板；密码回读不参与核验，不把字段保存成功当成真实送达。

## 邮件流程和兼容

- 注册与重发共用 confirmation。产品邮件提供验证码及“返回邮箱验证页”，验证后仍须用密码登录。
- recovery 提供验证码及“返回密码重置页”，避免点击 provider 恢复链接提前消耗 OTP 后无法在产品页设置密码。
- 只有当受控 RedirectTo 等于配置的 Web 根地址时，以上两个模板才采用产品 OTP 文案；其他链接调用方保留 Supabase ConfirmationURL，需真实 Admin 场景单独验收。
- magic_link、invite、email_change 保留对应的 provider 确认链接，reauthentication 保留验证码；不会因此自动开放这些产品入口。
- 七类安全通知说明已发生的变更与非本人操作的处理方式；不要求用户回复邮件或提交密码/验证码。

不要打开用户提供的真实验证链接做探测。实际收件验收需要明确授权后，由真实注册/重发/找回流程触发；同时验证 QQ/163 等收件、垃圾箱、过期 OTP、Admin 与限流。Resend 链接追踪/打开追踪应关闭，避免改变认证链接或收集不必要的行为数据。

## 恢复与证据

apply 之前把本次字段的旧值保存到已忽略的 `ops/exports/auth-email/`，不保存 SMTP 密码或管理 token。要恢复旧 SMTP，需要从原秘密存储取回原密码；旧值快照不是完整凭据备份。恢复时只覆盖此次变更字段、保留合法账号/会话，管理更新结果未知时先 plan 核实，不盲目重试或删除用户。

官方依据：[Resend SMTP](https://resend.com/docs/send-with-supabase-smtp)、[Supabase 模板](https://supabase.com/docs/guides/auth/auth-email-templates)、[SMTP 配置](https://supabase.com/docs/guides/auth/auth-smtp)。
