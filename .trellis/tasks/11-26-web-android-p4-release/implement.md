# P4 发布顺序

1. 联调签收，运行 pnpm -r typecheck、包测试与 build、CI 静态检查。复用 UI fixtures，保存 Android/iOS、真 TG/Admin 正负例和计费对账。
2. 核对 production 与 TEST 配置/ACL，手动逐文件部署 DB，再发兼容 Backend 并回归 TG。发布 Web、APK 与 assetlinks。公开指针及功能开关最后开启。
3. 验证 HEAD、Range、下载失败、签名、旧包/新包、指针回退和单调 versionCode。逐级升流，检查前 24 小时和七日窗口。
4. 触发停止条件即暂停受影响策略、会话发行或下载指针，保留原回调和对账。已安装包发更高 code 的恢复产物。确认真实部署与业务输出，追加 release SHA 和证据，交父任务签收。
