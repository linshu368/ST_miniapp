# P4 集成与发行设计

## 发布门槛

- 输入为 [P0 证据](../11-26-web-android-p0-evidence/implement.md)、[P1 兼容 Backend](../11-26-web-android-p1-auth/implement.md)、[P2 Web](../11-26-web-android-p2-frontend/implement.md)、[P3 签名候选](../11-26-web-android-p3-apk/implement.md)。TEST 和生产的域名、Auth、Bot、SMTP 和证书逐项确认。
- 灰度按 TEST、授权人员、生产小流量、全量推进。错绑、敏感数据、错误记账、Admin 变化、APK 广泛无法回跳或 SSE 缓冲立即停。持续 401/403/5xx 或明显延迟回归暂停并取证。
- 数据操作手动单文件，记录前后 shape、RLS/grant、依赖、索引/加锁、关键读写、对账和回滚。新身份启用后以兼容 Backend SHA 为回退点，优先撤开关。Shared Auth 模板及配置如发生变化，留差异、审批与恢复版本。
- Web、Backend 和 Supabase 部署以当前环境证据为准。发布前交接证书、CDN、App Link 域名和区域发行责任。

## APK 与版本

- 对象存储/CDN 提供 /android/stable/<versionCode>/st-miniapp.apk，版本文件不可变。manifest 带 schema_version、channel、version_code、version_name、minimum_android_api、apk_url、byte_length、sha256、release_date、release_notes_url，可信 HTTPS，响应 APK MIME、长度和 Range。
- 上传 → 公网验签/hash → CAS 更新指针 → 按需上调最小版本。发布 job 按渠道串行，迟到任务不能覆盖更新。/download/android 消费同一元数据。客户端首屏后检查新版，已退役时显示下载/帮助。非法 manifest 不阻塞启动，也不无限重试。
- 兼容窗口候选至少 90 天并按升级分布复审。新版异常撤指针，已经安装的设备重新发行同签名、更高 versionCode 的健康包。站外分发与开发者验证来源见 [Android 源稿](../11-26-web-android-rollout/research/02-Android-APK设计稿.md)。

## 观察

- 矩阵覆盖 TG Mini App、Android Chrome、iOS Safari、桌面和 Android 签名 APK；匿名、邮箱与 Telegram；前后端切号、跨环境混用、资源权限、断流、退出/撤销、旧包、新包、弱网及签名。
- 利用 Pino、Faro、Sentry、Grafana 和现有对账验证。首 24 小时提早判断故障，七日内按同口径、每关键组至少 200 样本再评估。成功/失败、冷/暖、网络与 WebView major 分组。
- 发布记录只带环境、channel、code、revision、release SHA 和结果。请求沿现有 trace/request/span。告警复用现有渠道，通知失败不阻塞业务。
