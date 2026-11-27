# Android APK 设计稿

基线为 2026-11-26 的 ST_miniapp 本地 HEAD c06971003ba5。本稿含 Android 总体架构、可分步实施的原生与业务接线设计，以及服务器分发运行手册。三端共用的身份 DTO、数据库变更、路由策略和业务开放矩阵见 [01 Web 与手机 H5 设计稿](01-Web-H5设计稿.md)。

## 一　总体设计

### 1. 目标架构和调整路线

Android 增加 packages/android 用户端发行工程，用 Capacitor 承载 packages/frontend 的本地 Vite 构建产物。安装后立即打开本地壳，运行时业务仍访问现有 Fastify Backend 与 Supabase。Web 和 Android 共享 SPA 入口及业务页面，Telegram 现有 Next 入口继续消费同一套共享页面、DTO 和业务 hooks。Android 构建仅额外装配安卓 adapter、专属路由和原生插件。

```text
packages/frontend ─ build:tg ────────────→ Telegram Next 部署
                 ├ build:web ───────────→ Web 静态部署与手机 H5
                 └ build:android-web ───→ 本地资产
                                             ↓
                                  packages/android / Gradle
                                             ↓
                        签名 APK → HTTPS 对象存储/CDN → 用户安装
                                             ↓
                                Fastify API/SSE → Supabase
```

- 选择本地 WebView 资源的原因是保留当前 DOM 渲染、Tailwind/Radix、React Query、图片/播放器、POST SSE 和回复富文本；远程前端更新不会替换已安装 APK 的可执行代码。Android 使用容器能力负责浏览器授权、回跳、安全存储、键盘/系统返回和文件选择。界面继续使用现有业务视觉设计。
- 首期 Android APK 支持邮箱注册、验证码、登录、密码找回、Telegram 登录、核心角色/聊天/个人中心和下载升级。Telegram 登录与 Mini App 同账户，邮箱与 Telegram 两条独立身份线路。策略按安装版与实际能力显示按钮，尚未完成渠道验收的支付、分享、上传及媒资功能逐项开放。
- 难点集中在 Telegram 真实 tgid 映射、可验证 App Link 回跳、进程回收后的认证恢复、SSE 返回前台后的对话一致性、签名证书和 Android WebView 的键盘/播放表现。采用 TEST APK 先走超时、无 TG App、链接未验证及覆盖升级的完整链路，再发内测生产候选。
- Android 专项增量估算 9–14 人日，纳入共同工期。工具链和资源装配 1–2 人日，原生认证/安全存储 3–4 人日，路由后退/键盘/SSE 及插件适配 2–3 人日，发行更新与真机灰度 3–5 人日。工具链和流式验证可提前推进。会话接入在共用 Backend 认证、策略协议和首条业务纵切的接口固定后并行。签名申请、设备协调和区域合规审核按外部排期计算。

### 2. 工作区边界与构建约定

```text
packages/android/
  package.json                 Android 工具脚本和固定版本的 Capacitor 依赖
  capacitor.config.ts           本地 webDir、localhost scheme、插件配置
  android/                     Gradle wrapper、app、Manifest、资源及少量 Kotlin
  scripts/                     构建资产同步/校验、产物检查
packages/frontend/
  src/standalone/               Web/Android SPA 装配、Hash/History 路由
  src/platform/                 端能力契约、Android TS 适配
  src/screens/                  三端共用页面主体
```

Capacitor 插件注册归 Android 工程，Frontend Android 入口只装配所需的 JS wrapper 和类型。版本统一锁在 pnpm lockfile。若插件 wrapper 需要在 Frontend 配置依赖，两处通过锁文件与构建校验检查同一 Capacitor 主版本，pnpm workspace 不跨 import Android 应用源码。只有 secureSessionStore、openSystemBrowser、handleAppLink、handleBack 和必要的系统分享/文件选择 API 可穿过边界。路由仓库、后台规则、用户表单和 HTTP/SSE 逻辑保留在 frontend/backend 原位置。

构建分离 TEST 与生产的 API origin、应用标识、回跳 host、签名及下载目录。生产配置用固定 HTTPS API allowlist，缺失时报构建错误。Gradle wrapper、AGP、JDK、compileSdk、targetSdk、minSdk、Capacitor 与插件版本按选定主版本兼容表锁定，在 spike 中确认后写入包配置和 CI。以候选支持基线 Android 8/API 26 做真机评估，最终 minSdk 取 Capacitor、插件、支持矩阵的共同下限；构建配置与下载页用同一实际 minSdk。Native 版只消费 webDir，release 中不设置 server.url 或允许任意外部站点在 App WebView 中导航。［[Capacitor Android](https://capacitorjs.com/docs/android) · [Capacitor 配置](https://capacitorjs.com/docs/config)］

## 二　详细设计

### 3. 启动、路由与宿主能力

1. 构建时给 Android 明示 surface=android，运行时核对 Capacitor native capability。Android 使用 Hash Router 处理包内路由及动态路径，refresh/冷启动不依赖 Next 服务。Web History 路由复用路由定义与界面。原生链接路由器只处理允许的 HTTPS host、固定路径和经过 schema 解析的参数，由 Android 入口转换成内部 route ID。任意 messageId、分享字符等按公共协议约束，权限由后端按用户校验。
2. 首屏流程为原生启动图 → 本地 app shell → 并行安全会话读取、策略缓存读取、公开首屏获取 → /api/auth/session 私有校验 → 按路由恢复登录或正文。安全存储初始化返回 expired/missing/error 时就地反馈，公开内容按可用性继续运行。凭据尚未验证时显示骨架，避免用上次账号的缓存绘制私有内容。
3. 入口装配 appUrlOpen、getLaunchUrl 和 appStateChange。监听在路由首屏之前安装，保留必要的单条待消费事件。冷启动和运行时可能同时报告链接，以有效 flow 和路径合并去重。前台回到 App 重新确认服务器会话，在前次会话/生成状态不明时复用 existing query 的安全恢复。
4. 系统返回按 Overlay/Sheet → 输入焦点/键盘 → 当前嵌套路由 → 业务 Tab 路径 → 系统默认行为排序。WebView history 与 SPA route 不双退。系统深链进入受限页，登录后只恢复该条经白名单校验的路由；无匹配页有确定的底栏落点。沉浸播放或聊天开键盘时保持明确退路。
5. 屏幕使用共用断点、safe-area 和现有聊天输入组件。系统状态栏、导航栏、软键盘 Insets 由 WebView 宿主统一提供，避免二次叠加 padding。测试 Android 手势与三键导航、横屏、字体放大、分屏、输入法切换。播放器刷新和图片上传时保持用户操作态，文件能力通过 Photo Picker 或内容 URI 并最小授权，压缩、尺寸和 MIME 以 Backend 最终校验。
6. 不同业务使用不同平台 action。外链走系统浏览器，聊天中可点击的外部内容沿用 reply renderer 的 sanitize 和安全链接校验。仅预先登记的应用内部导航可触发插件能力。CSP 精确限定脚本、连接和媒体对象来源，禁止动态远程代码、任意意图跳转、不安全混合内容及文件路径访问。读取账号凭据的原生 API 仅服务产品 Auth adapter，常规页面 props 不直接接触凭据。

### 4. Android 网络和会话

- 将 Capacitor Android 本地源显式配置为 HTTPS localhost，再抓包验证实际 Origin。以核实的精确源加入 Backend allowlist，保留现有 Web/TG 边界。WebView 的 Origin 只是传输信号，可被非浏览器客户端仿造。服务端按 Authorization: Bearer 的产品会话分支验证已签发 digest、有效期、配置和资源归属。Android fetch 走 credentials: omit，浏览器 Cookie 和 X-Init-Data 不与它混用。
- 普通 JSON 与 SSE 使用同一 Frontend prepareRequest 组装 origin、Accept、请求 ID 和 Android Bearer。SSE 使用 WebView fetch + ReadableStream + AbortController，禁用会缓冲 body 的全局网络代理/原生 HTTP patch。现有 /api/v1 对话流继续使用原 parser、trace id、首字报告、取消和恢复顺序。首期网络现状通过两个阶段实测，直接访问 Fastify 验证 transfer/flush，再按实际生产链路通过公网域名验证无代理缓冲。失败 POST 不自动重放，断开后沿用会话详情的生成状态与补收终态。
- 安全会话存储通过 Android Keystore 管理密钥，密文存 app 私有区，禁用备份迁移凭据，使用已核验维护的插件或一个只实现 read/write/clear 的小型 adapter。令牌进入 JS 内存只为请求，后台/页面进程重建从安全存储恢复。密码、验证码、provider token 不持久化。可重用的 App 回跳 verifier 也暂存加密区，成功、取消或过期立即清理。Keystore 失效、设备恢复、应用重装或密文损坏显示重新登录；每次只存在一个活动账户。［[Android Keystore](https://developer.android.com/privacy-and-security/keystore)］
- main 页面共享 401 处理。失效旧账号请求、SSE/Query 和草稿 scope 后切换到登录，账号数据按用户 UUID 与 realm 分区。登出先调用 Backend revoke 再清设备凭据；断网可本机退出并给明确反馈，远程会话由到期或安全入口撤销。正常登出后重放旧 token 应即刻拿到 401。下一次手机回前台不重新发密码登录或创建账号，只短路检查会话有效性。
- 本地离线可打开页面结构、版权信息、更新页链接和预先许可的公开缓存。首期离线不排队发送生成、支付、收藏等写操作。后台返回时复核网络和 server session 以保证用户、草稿、私有缓存一致，webview JS 崩溃或 app 被杀后使用现有服务端记录恢复续接。

### 5. 邮箱密码流程

Android 和 Web 使用同一套表单及 API hooks，按 delivery=android 接受产品会话响应。注册 → 邮箱验证码 → 登录 → 原生 store 原子写入 → GET session 请求验证 → 跳到受保护路由。邮箱已占用与找回请求的提示统一，登录失败区分账号待确认、凭据无效、限频、网络错误和信息过期。邮箱密码由 Supabase Auth 校验，OTP 默认采用手工输入，系统浏览器从邮件打开不需要传 token 回 App。

首次登录的 email auth subject 通过 Backend 的事务按同一映射建号。Web 和 Android 上同一邮箱账户互见一份真实历史与余额，任何 TG 登录仍绑定 TG 自身 UUID。密码更新成功后撤销本账户的所有站外会话，前台复核发现失效后提示再登录。注册、恢复、登录超时保持已提交/结果未知状态，避免点击叠加产生多次外呼或重复发送邮件。

### 6. Telegram 登录、回跳与配送状态机

Android 用系统浏览器或 Custom Tabs 打开授权，开发者在 BotFather 注册本环境 Backend HTTPS 回调。测试 Bot 与正式 Bot 单独管理。安卓只有授权入口和已验证 App Link，Telegram 没装也可走 Telegram 支持的浏览器认证逻辑。OAuth 登录过程中 WebView 不加载供应商站点，应用不接收供应商 access token 或 ID token。［[Telegram OIDC](https://core.telegram.org/bots/telegram-login) · [OAuth 原生应用规范](https://www.rfc-editor.org/rfc/rfc8252)］

```text
Android 安全存储中生成 app_verifier
  → POST /api/auth/telegram/start (android, SHA256 challenge)
  ← Backend 新建 flow_id + state + provider PKCE request
  → Android 保存 flow_id/到期/原始路由 → 系统浏览器授权
  → Provider 回调 Backend /api/auth/telegram/callback
  → Backend 单次 claim + provider 换码/验签 + 对照 tgid 解析 UUID
  → flow 转 ready，HTTPS App Link 唤醒 Android
  → POST /api/auth/telegram/android/exchange (flow_id, app_verifier)
  ← Backend 按 challenge + 有效期一次兑换 Android 会话
  → 原生安全存储提交 → 复核 session → 登录后路由
```

- app_verifier 和 provider PKCE verifier 分属两段。前者随机生成并加密保存在发起的 Android 安装实例，后者保存在 Backend 受控短期状态；两者独立。仅掌握浏览器回跳地址、flow_id 或安装包不能完成兑换。App Link 使用固定路径 /android/auth-return，URL 不携带 token、challenge、tgid 或个人资料。链接页面有“返回应用”及浏览器手工回 App 的提示；用户回来时可对本机唯一有效 flow 检查一次。流程取消时 App 和服务器通过期限清理，Android 不轮询供应商。旧 flow 的回跳与新登录并发时按本机单 active flow 处理，避免把旧结果覆盖到新尝试。
- 状态按 pending → claimed → ready → exchanged。POST exchange 返回 FLOW_PENDING 时保留本机凭据并可手动继续检查，收到 FLOW_USED/FLOW_EXPIRED 时清理本地事务并展示重新开始。拒绝、取消、过期、确认交换失败进入对应终态。一次性状态均由 DB CAS 更新，claimed 绝不重用 provider code；节点崩溃或上游结果未知时给用户重新授权。Backend 完成真实身份验证后才 ready。兑换时同一事务确认 ready 未过期且 S256 匹配、创建产品会话并标记 exchanged；无效 proof 不消耗合法兑换。短时间内同一 flow 的两次并发最多一份成功响应。如果写提交后响应丢失，客户端先查本地及同进程所获会话，确实没有凭据则新建登录流程，旧不可达会话按限额和过期规则清理。
- 供应商验签、Bot client 绑定、PKCE、允许时钟误差与 OIDC profile id 检查按 Web 共用设计。P0 必须用相同账号分别走 Telegram initData、Web OIDC、安装版 OIDC，断言同一个内部 UUID，且 Mini App 归因只由原进入行为写入。未分配正确 ID 时系统返回可公开错误，不创建替代账号。
- 回跳未验证、浏览器留前台、用户取消授权、网络超时、系统没法恢复浏览器任务时，App 保留明确“继续检查”或“重新登录”，成功只消费尚未兑换的本机 flow。超时或受限不把现有登录误清空。已授权用户切换其他账号需要先退出。

### 7. App Links 交付细节

- 正式分发使用一个受控 link host，APP Manifest 增加 VIEW、DEFAULT、BROWSABLE、autoVerify=true 并限制 HTTPS host 及应用回跳路径。通用导航与认证回跳有各自的可接受路径和参数 schema，敏感页面登录后再进入。Test 与 Production 分别配置 host、applicationId、证书指纹，生产关联文件从签名产物证书计算。
- HTTPS 发布 /.well-known/assetlinks.json，返回 200 与 application/json，没有重定向，使用公开 TLS，可直接访问，独立于 SPA fallback。新加域必须完成 Digital Asset Links 关联。Browser attempted link 不能把用户绕入自动下载或任意 URL。
- Android 先执行 adb shell pm verify-app-links --re-verify <applicationId> 与 adb shell pm get-app-links <applicationId>，再用 adb shell am start -a android.intent.action.VIEW -d <固定回跳地址> 检查安装、未安装、后台及强杀后的实际解析。系统设置禁用打开支持链接时也要验证退化文案。真实 Telegram 回跳的 system browser 和 Chrome Custom Tabs 均要跑通。［[验证 App Links](https://developer.android.com/training/app-links/verify-applinks) · [Capacitor Deep Links](https://capacitorjs.com/docs/guides/deep-links)］

### 8. 能力、页面与首批验收

- 共用角色大厅、公开作者、收藏、对话列表、聊天详情、个人中心、消息、已授权余额/订单视图。/auth/\* 与 Web 共用界面，Android 的认证回跳、升级提示、版本信息和离线系统状态位于独立路由/壳。Android 禁止展示 TG 宿主专属按钮，Telegram 登录也不能取得宿主能力。UI 按通用策略显示/隐藏/禁用，Server 按真实身份和业务规则校验。
- 聊天验收覆盖 Android Gboard 或国内常见输入法，横屏、系统返回、发送、选择/取消、后台生成、SSE 前台恢复、语音和媒体按策略延后。通过 release APK 验证真实 POST 的 start 到 delta、done、error、网络切换及已知断流的消息收敛。两台设备同账号发起并发操作，检查既有并发门禁和账务。系统锁屏不会触发额外计费。
- 多媒体、创作、分享的二期条件沿用 Web 路由清单，分别验证 WebView 媒体编解码、Range、内容 URI、权限撤回、文件选择失败、内存和旋转时恢复；插件只在有对应已启用业务时引入。支付首期保留已授权权益与历史读，渠道放开需要外部收银台的合同/能力、回跳单测、真实 TEST 订单与一次入账证据。状态有效性以 Backend webhook/主动查单为准。

## 三　签名、服务器托管与升级

### 9. 构建和签名流水线

- 自版本控制的源码与锁文件用归档 JDK/SDK/Gradle wrapper 构建，Windows 本地可用 gradlew.bat。工作流分为 PR/TEST 无生产密钥构建和受保护 tag 或 workflow dispatch 的 release 发布。CI 环境记录 commit、pnpm、版本、封装时间、签名指纹和构建摘要。发布 job 串行化同一渠道更新，晋级前比较稳定 manifest revision，旧 job 晚完成时不得覆盖新指针。PR 可打 debug APK 自动验，但发布前必须用与 production 接近的签名候选验覆盖升级。
- 生产 applicationId 和签名证书固定，TEST 使用独立 applicationId 以并存。versionCode 单调递增并按唯一发布序列校验，同一个 code 禁止覆盖不同内容。versionName 用业务版本号，安装更新必须同 applicationId、签名、可接受的 versionCode。签名密钥库、密码和发布权限放受控 CI secret/密钥仓，按角色授权，离线备份并做恢复演练。Gradle 只从 CI 注入读取，打包检查产物秘钥未入 bundle、source map 或构建日志。
- 候选步骤为冻结依赖 → frontend build:android-web → 校验产物 index.html、哈希、API origin 与插件 → 注入 webDir 并 cap sync android → Gradle assembleRelease → apksigner verify --verbose --print-certs → 检查最终 applicationId、versionCode、minSdk、签名 → 用 ADB 验干净安装及上版本升级 → 生成 sha256 与发布元数据。新 scripts 在包落地后实现，cap sync 的产物只同步受版本控制的原生输入，构建绝不提交 APK 或秘密。［[Android 应用签名](https://developer.android.com/studio/publish/app-signing)］

```bash
# 现有安装命令
pnpm install --frozen-lockfile
# 计划新增，分别由 Frontend 和 Android 包提供，不是当前仓库命令
pnpm --filter @miniapp/frontend build:android-web
pnpm --filter @miniapp/android sync:android
# 自 packages/android/android 运行，由工作包创建 Gradle 工程后可用
./gradlew :app:assembleRelease
# 用 Android SDK build-tools 对最终 APK 查验
apksigner verify --verbose --print-certs <release.apk>
adb install <release.apk>
adb install -r <newer-release.apk>
```

### 10. 发行服务器与下载界面

- 建议 HTTPS 静态文件服务器或对象存储/CDN 托管通用 APK，自动化先上传不可变版本文件，再校验公网 HEAD/GET/Range、Content-Type=application/vnd.android.package-archive、大小、SHA-256 和证书，最后原子更新发行 manifest。Backend 和数据库不承载大文件下载，也不继承数据库写权限。使用暂存目录与稳定目录隔离内测、灰度和生产。
- 候选对象名为 /android/stable/<versionCode>/st-miniapp.apk，版本文件 immutable，稳定 manifest 短缓存加 ETag。manifest 字段包括 schema_version、channel、version_code、version_name、minimum_android_api、apk_url、byte_length、sha256、release_date、release_notes_url；固定可信 HTTPS origin 和允许路径。发布指针与下载页共用这一份元数据。最小受支持的 APK code 由 Backend client-policy 单独维护，发布顺序是 APK 可下载 → manifest 更新 → 必要时上调最小版本。
- Web /download/android 显示版本、发布日期、大小、适用 Android 下限、更新说明和下载安装按钮。用户通过浏览器下载，并按系统提示授权当前安装来源，不要求用户关闭 Android 安全防护。应用内更新只打开可信下载站，手动触发安装，首期不申请自升级安装权限。下载失败保留重试与支持说明，iOS/桌面只显示适用情况和继续使用 Web 的入口。
- 分发上线前确认包名的注册与发布地区规则。Android 官方当前列出从 2026-09-30 起部分地区和参与的安装渠道先行实施开发者验证，扩展计划仍在推进。由发行负责人在目标地区、拟安装方式和实际设备上核对开发者身份、包名及证书注册要求，不能把网站可下载等同于所有设备可直接安装。［[站外发行](https://developer.android.com/distribute/marketing-tools/alternative-distribution) · [Android 开发者验证](https://developer.android.com/developer-verification)］
- 公网下载失败率、manifest 命中、版本和安装后的首次会话按隐私安全字段观察。对外发布前确认签名持有者、备份恢复责任、下载基准与域名续期责任。清理旧产物前核对升级窗口和审计留存。

### 11. 版本兼容、灰度和回退

1. 上线顺序为 TEST 数据库扩展、兼容 Backend、站外 Web 和 TEST APK、真实设备回跳/覆盖安装、生产数据库预飞、兼容生产 Backend、公开下载。阶段灰度优先按发行渠道/测试资格，给产品和客服可见的版本规则。APK 二进制与协议向下兼容，Backend 在逐户更新前同时接受当前与仍处于兼容窗口内的稳定版 API/SSE。建议至少留 90 天兼容窗，依据实际升级分布审查。已安装 App 不依赖远程同版前端资源继续运行。
2. 启动不等待升级检查。首帧后拉 manifest 与策略，当前版本落后但仍支持时可跳过提醒；低于安全/兼容最小门槛时显示升级说明、可信下载与退出选项，允许公共帮助界面。服务端对新能力做兼容守卫，客户端报告的 versionCode 只用于 API 兼容，关键授权依然依赖会话和资源归属。离线缺少策略时使用已验证的本地快照并只允许本地/公开安全行为。manifest 非法、404、CDN 回源失败不得导致升级死循环。
3. 发布异常先撤发行指针并暂停站外新功能。用户未安装可回到已验证版。已经安装新版本的设备常规不能用低 code 覆盖回退，需对最后健康 commit 重新签发更高 code 的修复 APK，并验证本机状态兼容。服务器回滚到兼容 Backend，保留旧协议/新账户数据与账务。发现错绑、数据越权、误记账、广泛 401、不可回跳或流被缓冲时停止扩大灰度，定位到签名、App Link、WebView、Backend 与 DB 其中的真实故障。

## 四　分步开发和移交

### 12. Android 工作包

1. A0 工具链与真机 spike。新增 Android 计划的构建验证，不在生产发包。用一页/小流验证 WebView origin、构建及签名、两次覆盖安装、App Link、 POST SSE 与系统浏览器，记录版本、设备、证书和观察。必要输入为测试域名、测试 Bot、可签名 APK 和至少一台真实 Android 设备。通过后锁定 SDK/Capacitor 版本和包名。共用 Backend 接口先约签。
2. A1 静态资源入包和路由装配。建立 packages/android、gradle wrapper 与 CI TEST 构建，Frontend 装配 Android provider、Hash 路由、平台策略 adapters 和本地空网壳。通过条件为冷启、刷新、真实设备路由后退及缺 URL 的构建失败。Chrome devtools 检查依赖图和 API CORS。
3. A2 实现会话与 OAuth。先邮箱 OTP 流和 session，再新增 App Links、系统浏览器和一段待兑换状态。Backend/Android 同时验证错 host、过期、签名失败、状态重放、响应丢失、冷启动恢复、多个标签/链接和账号复用。对 debug、release 签名分别跑手工验证，确认后台去敏日志行为。真实测试 TG 账号要在 TG、Web、APK 比对 UUID 与归因。
4. A3 业务和性能。打开先期页面及功能，结合现有 shared schema、SSE 和测试 fixture 做不同系统环境验收，回归权限、缓存、注入、重复写入和不重复计费。运行最窄布局、低端 WebView 和系统进程恢复检查。语音与媒资按策略串行放开，跟踪真实签名 URL 延迟和播放结果。
5. A4 签名和发行。设置受保护工作流、下载目录、manifest、SHA-256/证书验证和安装说明。先验 fresh install 和覆盖升级、断网/限速下载、错误证书安装拒绝、未验证域名 fallback、版本阻断和更高 code 回退包。发布前验证 TEST 与 production 签名/域名隔离，再逐级灰度。完成后交接取包入口、构建 SHA、证书指纹、兼容窗口及回退 SHA。
6. A5 观察与常态维护。按版本追踪安装后首次启动、会话验证、授权回跳、流式性能及错误。用同设备和网络比较上一个候选。新增功能走设计评审、策略、验收矩阵和发布说明。Telegram iOS/Android 原入口按共同设计回归，独立 Android 版无需开 iOS 原生发布流程。

建议把登录态切换、登录返回目标页、系统返回、公开降级、对话断流恢复和升级提示纳入现有 packages/ui-tests。浏览器预览复用 @chat、@profile 及业务分组的 fixture 流程。App Links、Keystore、物理设备键盘、系统安装、真实 Chat SSE 和真实支付仍有 Android 真机及 TEST 档。测试组合至少包含选定最低支持版本代表机、当前稳定版本代表机、不同 ROM、真实发布签名、Telegram 装/未装、用户拒绝、首次安装、上版覆盖升级与卸载重装。覆盖账号边界、签名或链接异常、密钥损坏、错误币种/订单归属和流中断后同轮恢复。P0 明确需要现有测试覆盖的位置，新增测试文件按仓库规划审批。

### 13. Android 性能与观测目标

- 目前没有该 APK 同口径真实基线，P95 baseline=null。通过内部签名包建立分段基线。新增目标是用户点击应用图标至本地首帧 P95 ≤2 秒、登录页可输入 ≤2.5 秒、角色大厅/首个聊天可用 ≤3.5 秒。支持设备的冷启动、缓存恢复、断网页和 4G/Wi-Fi 分开。首帧预算包含进程与 WebView 冷启动，不把本地首帧当成业务可用。版本更新与授权前的策略异步获取不抢占原有关键查询。媒体按路由加载，SSE 分批提交文本，沿用原 renderer 的终态处理与首字测量。
- API 性能与 Web 共用目标，session/policy P95 ≤500ms，首次聊天 SSE 额外 transport/auth P95 ≤150ms，邮箱/Telegram 服务端验证 ≤2 秒。Android 再单测浏览器返回至兑换成功 P95 ≤2 秒，排除用户在 Telegram 授权所花时间并单列外部等待和失败率。开壳、API、聊天、Web H5 Android/iOS 和 Telegram Android/iOS 分别填 P95，保持各端指标边界清楚。iOS 原生页面在本工作包无发行对象，iOS H5 和 TG iOS 使用共用规划指标。
- 用现有 Faro/Sentry、HTTP Pino 与 Grafana 观察 launch→frame、frame→usable、request→first chunk、first chunk→首字、回跳→兑换、timeout/error。第一天看明显故障，灰度七天做可比 P95，至少 200 个有效样本才作达标判断，额外记录 WebView major、冷/暖态、网络和 release。基线来源及可执行验证进入 Trellis。既有 TG P95 和慢率失守时先停共用功能放量。
- 原生事件建议 android.launch、android.auth.return、android.distribution.check，限枚举 build、phase、latency、outcome 和 safe error。Native 与 Webview 连接用用户无关的短期 opaque span/request 关联，Backend 仍用 Pino/ALS。失败路径包括未验证 deep link、冷启多次回调、Keystore 错误、兑换过期、断流、离线、404 和下载校验失败。为关键按渠道失败率使用现有告警规则。对 URL query、登录 token、原始 App Link、邮箱、文件路径、deviceId、聊天内容与图片做禁止采集。完成新增功能 planning 的日志和 Android/iOS P95 元数据后，再按项目流程启动开发。
- 发布是否完成，以签名 APK 在目标机安装/升级、两条身份流、Telegram 同 UUID、一个真实 SSE 轮次、已授权余额验证、以及回退演练通过为准。当前稿为设计，签名资产、实际设备支持范围、App Links 域名控制权、测试与生产部署，仍须实施时按工作包核验。
