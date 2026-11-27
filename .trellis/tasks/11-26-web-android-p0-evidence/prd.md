# P0 三端可行性与基线

为后续改造提供可复核证据。范围包括身份、旧数据、真实 Web/Android 传输及观测。设计以共用当前环境 Supabase Auth 为用户决策，验证公开产品流程与现有 Admin 隔离。P0 交付调查、短期 TEST 验证记录和实施建议，不承担产品代码或生产切换。

## 验收

1. 同一环境使用两个独立 TEST Telegram 账号，对照 Mini App user.id、OIDC 已签名 profile id、sub 和预期业务 UUID，证明匹配唯一且不误写 Mini App/Bot 归因。记录缺失与拒绝结果，隐藏全部原始证据和身份值。
2. 枚举当前 app_core.users.tg_id 非空/唯一依赖、建号/赠送钱包、TG 专属 consumer、客服/分析视图与 Admin Auth。产出 consumer 清单和迁移顺序。TEST 与生产 catalog 结果分别注明日期、环境、来源和缺口。
3. 同站 Web Cookie 在 Android Chrome、iOS Safari、桌面浏览器验证登录、退出和精确 Origin；Android 签名候选验证本地 Origin、系统浏览器返回、已装/未装路径和真实 POST SSE chunk。
4. 用隔离 TEST 产品账号、Admin 账号及保留邮箱样本走注册、验证码、恢复、临时 session、管理入口等正反例。确认共享 SMTP/模板/限流的影响。每个风险项均可出示结果及下游放行决定。
5. 记下首屏、接口和聊天首字基线的实际来源、口径和样本数。无可见样本写 null。对未证实能力明确对应功能保持关闭和再验条件。
