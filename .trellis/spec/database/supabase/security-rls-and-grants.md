# 安全、RLS 与授权

- 托管 Auth SMTP/模板属于 Management 配置，不是数据库 migration。anon/service_role/项目 Secret Key 不能作为账号 Management token；脚本须拒绝明显凭据类型错误、固定确认 TEST 目标、限时且不重试不确定写入。只更新本次 SMTP/模板字段，保留 Admin redirect 与认证/通知开关；密码不写日志、模板预览或可提交快照。现有受控工具为 ops/auth-email，实际邮件仍由 Supabase Auth 生成并验证 OTP。

- 暴露到 PostgREST 的表/view 必须显式评估 RLS；启用 RLS 不等于已有有效 policy。
- policy 以最小权限区分 SELECT/INSERT/UPDATE/DELETE，测试匿名、登录用户、运营和 service role 的允许/拒绝路径。
- grant 与 policy 同时审查；不得用宽泛 schema/table grant 绕开设计。`service_role` 只在服务端 secret 环境使用。
- `SECURITY DEFINER` 函数必须固定安全 `search_path`、schema-qualify 对象、校验调用者/参数、撤销 PUBLIC execute 并显式 grant。
- RPC 必须限制可写字段、幂等/并发语义和错误泄露；禁止返回 SQL、内部 token 或无边界行集。
- 敏感列最小化暴露；日志和文档只记录结构/计数，不记录业务行或个人信息。
- 跨 schema FK/function/view 会扩大权限与发布耦合，设计必须列出依赖和回滚顺序。
- 不可变表被外键引用时，检查被引用表 owner 的行锁权限：`SELECT FOR KEY SHARE` 除 SELECT 外还需至少一列 UPDATE。可用最小列级授权配合既有不可变触发器，不能只验证 SELECT 就认为开轮/写入可用。本地回归用非 superuser owner，并覆盖角色继承及 API 角色表/列授权漂移。
- `app_core.text_postprocess_versions` 只允许发布 RPC 写入，直接 UPDATE/DELETE/TRUNCATE 由 `ENABLE ALWAYS` 触发器拒绝。current-postprocess RPC 必须由 `postgres` 拥有、`SECURITY DEFINER`、固定安全 `search_path`，仅授予 `service_role`/`postgres` EXECUTE；`anon`、`authenticated` 与 PUBLIC 不得读取快照或执行 Admin/开轮内部 RPC。
