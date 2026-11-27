# P3 Android 实现设计

- packages/android 固定 Gradle wrapper、SDK、AGP、JDK 和 Capacitor 主版本。以 P0 工具链和支持矩阵确定 minSdk，Android 8/API 26 作为评估候选。webDir 消费 frontend build:android-web，release 使用包内资产。按已开放业务最小引入插件。同步 README、架构与专题 spec。
- 原生能力提供 secureSessionStore、openSystemBrowser、handleAppLink、handleBack 及已审阅的系统 API。Android Keystore 持密钥，私有目录存密文、禁备份迁移，令牌仅短时存在请求内存。密文损坏、重装和密钥失效回到登录。前台复核服务器会话。离线退出清本机并提示，远程会话正常撤销或到期。
- 运行时核对 WebView 本地源，Backend 允许精确 HTTPS localhost。Android Bearer 使用已绑定 transport 的会话，CORS 与身份分开。WebView fetch + ReadableStream POST 复用 SSE、取消、首字和恢复。网络未知时查会话状态，避免重放写入。
- App Link 用固定 HTTPS host 和有限 path，Manifest autoVerify 与 assetlinks.json 的包名/证书一致。系统浏览器完成 OIDC，App verifier S256 与供应商 PKCE 分离。App 暂存单一 flow_id/verifier 和有效期，冷/热 appUrlOpen 与 getLaunchUrl 去重。Backend 同事务验 proof、创建会话及标记 exchanged。错误 proof 不能消耗合法事务，响应丢失且本地无凭据则新建授权。固定 Link 无 credential，链接验证失败时提示手动回 App 检查本机 flow。前台不会无限轮询。
- 后退优先模态/键盘，再嵌套路由与 Tab，覆盖三键和手势。Insets 单一所有者，测横屏、分屏、字体和输入法。外链走系统浏览器，富文本与 URL 复用现有规则。宿主开关控制分享、Picker、媒体权限，高风险渠道默认关闭。
- TEST 和生产分别管理 applicationId、证书、域名和发包权限。用 Gradle :app:assembleRelease、apksigner 检查签名、ID、versionCode 和 minSdk。发行包路径不可变，记录 SHA-256、构建 SHA 和证书指纹。CI 密钥受保护，产物和日志去敏。回退同签名并提高 versionCode，公开发行由 P4 持有。

详见 [Android 源稿](../11-26-web-android-rollout/research/02-Android-APK设计稿.md)。
