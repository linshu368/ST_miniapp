# P0 证据获取顺序

1. 记录本地 HEAD、origin/dev、仓库版本与关键文件。执行 rg 和只读 catalog 盘点，填 consumer 列和组件复用路径，先整理不会触发远端的工作。
2. 核对 TEST 环境标识和实际接入资源。验证 E1/E2。计时按操作和白名单结果记录。收集已审批的临时 TEST 样本，不持久化授权码、JWT、邮箱或密码。
3. 验证 E4。用 Android SDK 的 adb shell pm verify-app-links --re-verify 和 pm get-app-links 检查签名链接。浏览器与 APK 同时查首 chunk 所见时间、401/403/503 和断流恢复。
4. 汇总 E3/E5。对比数据库 catalog、迁移和运行时；保留旧 TG 正向流程。建立去敏 evidence.md、consumer-inventory.md、按端 P95，给每项标 pass/blocked 并标出证据范围。
5. 联系后续任务只使用已证实的契约。P1 继承安全守卫及建号/账务结论，P2 消费 Web Cookie 和 TG 启动对照，P3 消费原生兼容与回调，P4 消费性能/门槛证据。Auth 隔离测试不过时继续独立公共/Android 壳工作，邮箱入口保持关闭。
