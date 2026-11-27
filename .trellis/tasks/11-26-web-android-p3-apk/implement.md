# P3 实施顺序

1. P0 签收后完成工具链、真实 WebView 和 App Links 最小验证。P1 会话与 P2 资产契约稳定后进入集成。
2. 建工作区包、cap sync、Gradle、debug/release CI，锁定环境及 API URL，能检测证书、版本和 localhost 配置错误。
3. 完成安全存储、Hash 路由、返回、Insets、邮箱 session 与系统浏览器回跳。验前后台、死进程、错误域名、未验证入口、同时到达两链接、过期、provider timeout、重复兑换、断网退出。
4. 运行 pnpm -r typecheck、相关 shared/backend/frontend Vitest、pnpm test:ui --grep '@chat|@profile'，并运行新增 build:android-web、sync:android。原生机运行 apksigner verify --verbose --print-certs、adb install、adb install -r 与 adb shell pm get-app-links。覆盖最低支持、当前版本、ROM、输入法、断流和权限。
5. 交付签名候选、SHA-256、指纹、真机矩阵和更高包号回退演练。跨端联调的业务证据按请求关联，原生崩溃和安装错误单独收集。
