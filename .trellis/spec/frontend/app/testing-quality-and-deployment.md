# Frontend 测试、质量、性能与部署

Web修复发布须核对目标部署的实际commit SHA与线上auth chunk，不能把域名/API重部署成功等同新版功能上线。2026-11-29注册验证码缺失源于独立Web仍以5f7b2b03构建，88f841e3的三行表单只存在于新代码/Backend。部署后同时核对输入框、发送/倒计时文案、API地址、直链与缺失资源404；邮件模板及Site URL按Backend→模板→Web顺序对齐，真实收件另行验收，见docs/web-h5-release.md发布记录。

2026-11-29 TEST 认证配置补充：`pr-1273` 已按用户要求开启邮箱能力，接口返回 email=true、telegram=false；Origin 和状态密钥等配置已同步，OIDC/Web 支付保持关闭。能力开关及服务在线不等于真实登录验收；默认 vercel.app/up.railway.app 跨站 Cookie、SMTP/OTP 和退出恢复仍需独立取证，不能由公开 capabilities 推定通过。

Web 登录页验收同时核对匿名 session 为 401；若后端返回 Dev 用户，ProductAuthGate 会按已登录进入业务页，即使邮箱能力已开启。远端验收须先禁用开发绕过，并刷新文档以丢弃旧 React Query 会话缓存；不要通过增加第二套登录页或删除用户记录修复此配置问题。

2026-11-29 Web 测试部署补充：独立项目 `st-miniapp-web` 使用仓库根、Other preset、Node 22、`build:web` 与 `packages/frontend/dist-web`。本次通过 Vercel API 指定提交发布；API 不自动选择 `vercel.web.json`，其有限页面回退及缓存规则已在该项目 Routing Rules 单独登记并验证。后续改该文件须同步此项目规则，或通过 CLI 显式选择该文件；不能假定 Git 推送自动发布。访问保护保留，登录/支付验收仍待完成，详见 `docs/web-h5-release.md` 部署记录。

2026-11-29 Web 候选：`pnpm --filter @miniapp/frontend build` 经 `scripts/build-miniapp.mjs` 调用原 CLI。Windows 先用 Node rm 清理固定 `.next/standalone`（不跟随 junction），避免 Next 14 的 recursiveDelete 清理到 pnpm 原依赖；不要绕过包装器重复裸跑 next build。验证要包含连续两次 Mini App build 和随后的 Web build，而不只重装依赖后单次通过。Web 部署配置为根 `vercel.web.json`；真实域名/缓存/404/同站 Cookie 和 Node 22 Docker 健康仍按 TEST 门禁签收。

2026-11-19 冷启动本地候选：UserSettingsHydrator整体位于已有deferred-entry-effects chunk，Providers保留SDK初始化、启动参数捕获、本地profile hydrate与核心页面。同步器继续使用原query key、backgroundReady、导航安静窗和profile/chat路由条件；不把可选模块加载变成核心页面的串行依赖。根入口无cookie/chats cookie与直接/chats的现网HEAD均为200/CDN HIT，本轮不修改公共缓存。完整六个慢样本、静态依赖和观测边界见 `.trellis/tasks/11-19-cold-start-round2/research/diagnosis.md`；本地@startup不代表真实Telegram P95达标。

## 根入口冷启动（2026-11-16，本地候选）

PagePerfTracker 接收解析后的语义 pathname，在 SDK 就绪后立即启动，不等待 History fallback 结束；等待框架不能逃过 document watchdog。路径规范化前后同属一个真实落地页，不重新计时。standalone 快照和本机 cold-start 日志位于 gitignore 覆盖的 output 目录，不提交生成服务器产物。

根路径按 landing cookie rewrite 到已有静态页；首次 document 必须 200、无 Location/redirectedFrom。Providers 仅从真实 layout segments 解析两个入口，SSR/初次 hydration 不读取可变 cookie；SDK 捕获和敏感 URL 清理后，微任务中调用原生 replaceState(null, '', canonicalPath)，由 Next 复制内部 state 并同步 pathname。不要把带 \_\_NA 的 history.state 传回此调用，否则 Next14 跳过 Router 同步。业务等待规范路径；受限 History 环境仅走保留内存身份的 SPA fallback。不得 reload 已脱敏 URL 丢失身份。

复用 @startup 覆盖新旧用户、无效 cookie、阻塞/恢复 JS、邀请绑定、History、无额外 document/RSC、无 hydration 错误；保留既有 bridge 去重/失败测试与 Telegram 真机验收。会话可见第一页 critical、分页 normal，signal/总期限不变。groups 指标使用有限 conversation_groups，Faro 白名单在 grafana-schema.ts；历史 detail 含 groups，按发布边界分开比较。

## 慢页面公共等待回归（2026-11-12，本地候选）

- 请求期限验证必须占满真实 request-concurrency 槽再发请求，断言排队过期没有 fetch、取消不重试、槽可再次使用；再验证排队加响应体消费共用原单次预算。仅测 fetch 自身超时不能证明完整等待有界。复用 `client.retry.test.ts`、`request-timing.test.ts` 与 `request-concurrency.test.ts`。
- 创建结果缓存必须用实际 QueryObserver 验证 disabled→新 query key；仅断言 `refetchOnMount:false` 配置不能证明不重复 GET。首次订阅后恢复 staleTime=0 不应再 GET，之后 focus/invalidation 必须能读到新服务端状态。复用 `conversations-entry.test.ts`，不扩大历史会话 TTL。
- Android 导航调度须覆盖深层 Link、popstate、旧 generation、成功/失败与4秒兜底；下载属性即使为空仍是下载，不应触发调度。验证监听清理与 iOS 不受影响，不能只测底栏五入口。
- Next 大厅代理断言调用方取消499、期限504、网络502的 JSON envelope 和 no-store；同时保留公开latest与推荐/selection缓存隔离。禁止把错误响应改成成功或提前ready来降低P95。
- UI 复用既有 @startup/@navigation、@chat-sessions/@chat-history、@creator-data/@wishes、@profile/@image 场景。首次 Next dev 编译超时应保留trace，在文档已有常驻预览服务完成首次编译后复跑；不延长断言超时或跳过业务检查。封面fixture必须可被浏览器真实解码，不能绕过产品校验。
- 本地通过仅证明实现与恢复路径。生产对照按 route/platform/release 及导航/冷启动/挂载分别统计，同时验证error/stall/left；Sentry请求计时纳入排队后的版本边界须注明，不能混加不同出口的timeout计数。
- 本机Windows+pnpm的Next14 standalone产物包含指向真实依赖的绝对junction；`next/dist/lib/recursive-delete.js` 会stat并递归跟随目录符号链接。重复build前应将本轮生成的 `.next/standalone` 整体移到仓库内、构建目录外的 `output/build-snapshots/`，移动前核验源/目标绝对路径均在workspace内且目标不存在；不得递归删除这棵链接树。依赖已被清空时按原锁文件恢复并重新验证，不以更换依赖版本或修改生产output选项临时绕过。

## 当前测试基础与要求

2026-11-23：Vitest的oxc.jsx.runtime显式为automatic，以便Node单测用renderToStaticMarkup检查现有TSX组件的加载/错误/可用状态；不启动DOM、浏览器、页面服务或Playwright。SSR静态断言和轻量hook运行器不能替代真实UI交互或Telegram验收。

当前 Vitest 重点覆盖纯逻辑/API parser/store：conversation SSE、会话标题、模型 cache、聊天入口/额度弹窗、composer 布局/回复展示、Telegram hooks/launch URL、Sentry sanitize、通知工具、用户 profile store，以及 Next lobby route。暂无完整 RTL/jsdom/E2E 体系；不能把缺失说成已覆盖。

开发期页面验收位于 `packages/ui-tests`（[使用说明](../../../../packages/ui-tests/README.md)）：`pnpm preview:ui` 启动真实页面与本地虚构API，`pnpm test:ui --grep @profile` / `@roleplay` / `@chat` / `@image` 按组复跑。默认390×844、narrow项目320×568。公开契约约束fixture，未知接口501并使验收失败；无生产代理，自动浏览器拦截外网。手动3120/3121与自动3130/3131独立，串行场景重置；本地Next开关隔离缓存与派生tsconfig，生产仍用默认配置。截图/trace/报告不提交。原有逻辑/计费/迁移测试保留；系统键盘、Telegram原生保存和真实供应商调用继续专项验证。

- 纯函数/转换：边界值、非法输入、时区/金额、空数组。
- API/SSE：headers、envelope、非 2xx、abort、chunk 分割、error/EOF、cache invalidation。
- Store：hydrate 优先级、localStorage 失败、action 不变量。
- 页面/组件新增关键逻辑时优先保持可测试边界；只有测试必要性已确认时才抽取纯函数或引入最小 DOM 测试基础设施，避免为测试制造无业务价值的抽象。
- Bug 修复先在规划/风险评估中确认是否需要复现测试文件，未确认时不自动创建。支付、发送/重生成、删除、邀请/奖励始终至少执行现有相关测试和可重复人工场景。

## 质量命令

```bash
pnpm --filter @miniapp/frontend typecheck
pnpm --filter @miniapp/frontend test
pnpm --filter @miniapp/frontend lint
pnpm --filter @miniapp/frontend build
```

shared contract 改动追加 `pnpm --filter @miniapp/shared test` 和所有消费者 typecheck。检查组件无直接 fetch、无数据获取 useEffect、无 DB 行类型、无其他应用 import、无新增 `any`/CSS、无 ST bridge 代码。

## 人工验证矩阵

- Telegram WebView 与普通浏览器 fallback；真实/缺失 initData；冷启动和重新前台。
- 320px/常见移动宽度、安全区、横竖屏、软键盘、长文本/长列表、慢网/离线。
- 大厅 loading/error/empty、详情/收藏；聊天首轮/历史分页/SSE/错误/取消/重生成/会话管理；语音播放/生成。
- 充值下单、回跳、pending→终态、重复点击；订单/流水分页；通知/客服已读；邀请/社区失败与重复操作。
- 键盘 Tab、焦点恢复、screen-reader label、reduced motion、对比度。

## 性能、监控与安全

- 列表图片声明尺寸并延迟加载；避免 render 中 O(n²)，音频用 map；稳定 key/memo 只在测量后使用。
- 大组件按功能拆分但不创建无意义 wrappers；重依赖/Devtools/replay 延迟或仅相应环境加载。
- Sentry 事件必须经 sanitize；禁止 initData、token、支付信息、聊天正文、完整 API body。`global-error` 提供 reset，但不暴露内部错误。
- Grafana 工程出口仅允许白名单 measurement/event 与 app/公开 SDK 版本 meta。托管 intake 要求的随机 `X-Faro-Session-Id` 仅在 exporter 内存期复用、只入请求头，不持久化、不进入 body/事件属性/聚合标签、不绑定业务用户；不得因此恢复 SDK session/user/page/browser/trace meta 或自动 instrumentation/Replay。SDK 的 Web Storage 可用性探测不等于允许持久化该标识。
- Faro 2.13 默认传输的 `Idempotency-Key` 与当前托管入口 CORS 不兼容；工程出口仅扩展公开 `send/promiseBuffer/getTransportBody`，复用 20 批/并发 1 的原队列，出队后单次 fetch 三秒超时，不重试、不读取响应正文、不改全局 fetch 或 SDK 私有字段。Node 202 不替代浏览器 OPTIONS/POST 和 Cloud 实收验收。
- Session Replay 画面的聊天正文例外见 `api-dataflow-and-state.md`：Sentry Replay 允许显示用户输入和模型回复；该例外不适用于 Sentry 事件、日志或自定义事件属性。Sentry Replay 现有 `maskAllText: false` 不改；采样策略见 `.trellis/tasks/10-21-sentry-ux-monitoring/design.md` §4（2026-10-21 起：普通 trace 与 Replay 会话降采样，慢请求/卡顿/报错事件全量上报并带 Replay，不再是 100% 采样）。
- Markdown 始终 sanitize；外链/图片 URL 使用允许协议；不得用 `dangerouslySetInnerHTML` 绕过现有安全层。
- 回复后处理至少覆盖 artifact 好坏隔离、旧 `NULL`/缺失版本原文退化、流式不挂载 renderer、终态 choice 可用和同步防双击。真实 Worker 安全/DOM 行为由 `@miniapp/reply-renderer` 测试承担；Telegram WebView 真机仍是发布门禁。

## MiniApp 启动框架与 P95

以下为既有SDK兜底与历史v1口径；本地HTML轻量路径和v2的4秒预算见后文「轻量HTML开屏与4秒预算」。

- `Providers` 在 Telegram 初始化前输出 `EntryShell`：角色入口 `/characters` 复用 `LobbyShellSkeleton`，导航复用无请求的 `BottomNavShell`；视频流 `/watch` 保留页面容器和主导航，不显示“加载中”文字，其他入口提供通用加载提示，深层路由沿用导航隐藏规则。初始化前不挂业务 reader，不读取身份或 storage。
- 初始化完成后，`startup-timing.ts` 检查框架并等待两次 `requestAnimationFrame`，给浏览器一次绘制机会，然后经 SDK `miniApp.ready()` 通知 Telegram 展示。不能用 `init()`、接口返回或封面 onLoad 替代该通知；普通浏览器/旧客户端安全降级，遥测失败不能影响 ready。
- `startup.shell_ready.duration`（distribution，ms）：本次文档导航到初始化后框架提交并获得绘制机会的耗时，包含 HTML/JS 下载和 hydration。`measurement=post_render_frame` 表示它是框架可展示时间的保守近似，可能晚于静态 HTML 的实际首绘；不是 FCP、完整内容就绪，也不是原生遮罩实际消失时刻。
- `startup.telegram_ready.duration`（distribution，ms）：同一起点到成功发送 `ready()`；`unavailable`/`failed` 不生成这条指标。shell 指标的 `telegram_ready=sent|unavailable|failed` 可区分真机与降级。
- 两指标每份文档最多一次，SPA 切页和 BFCache 恢复不重记；StrictMode 清理不会伪造离开。`startup.outcome`（count）记录 `shell_ready|background|left|missing_shell`；观察期间切后台/提前离开的样本不进入耗时分布，恢复前台后仍通知 Telegram 展示。未执行到埋点的 JS 下载失败/初始化失败及用户点击入口到 WebView 导航前的等待不可观测，不能声称覆盖全部打开次数。
- 指标只带入口路由模板、`tg_platform`、`net_type`、`measurement` 和 ready 状态，不含用户 ID、完整路径、query、initData。未知路由归 `/other`。`beforeSendMetric` 只对 `startup.*` 使用属性白名单，移除 SDK 自动附加的用户身份/Replay ID，保留 `sentry.release`、`sentry.environment` 和 SDK 版本；其他指标沿用既有处理。无需新服务或新环境变量。
- P95：在 Sentry Metrics 选择 `startup.shell_ready.duration`，聚合 `p95`，过滤 `sentry.environment=production`、`telegram_ready=sent`；按 `route` 分组并显示 `count`。通过 `sentry.release` 比较版本，按 `tg_platform` 分开 Android/iOS；`startup.telegram_ready.duration` 同口径另画。`startup.outcome` 同时显示各结果计数，不能将失败填成 0ms，也不能平均各分组 P95。历史 `page.ready.duration` 起点不同，不能用于此指标的旧版对照或回补。
- 本地回归：`pnpm test:ui --grep @startup` 在关闭 JS 的移动浏览器中验证视频流/角色/短剧 HTML 的框架、主导航、无业务请求和无横向溢出；`page-tracker.test.ts` 覆盖导航零点、单次上报、StrictMode、后台/离开、桥接/遥测失败。Telegram 原生遮罩与线上指标接收仍需发布后的真机验证。

### ready 前分段诊断（本地增量，待发布）

- 复用 `startup-timing.ts`、Sentry Metrics 和现有 `beforeSend`；新增轻量 `startup-phases.ts` 只记录首次单调时钟时间戳。Providers 模块执行后、首次 render、SDK 初始化前后、用户资料/启动副作用结束打点；StrictMode 和 rerender 不覆盖首次时间。无新网络出口、环境变量、数据库或依赖。
- `startup.stage.duration`（distribution，ms）带有限 `stage`、`startup_bucket=normal|slow`、`definition=startup_phases_v1`，保留入口模板、平台、网络与 ready 状态。连续阶段为 `before_providers → module_to_render → render_to_init → telegram_init → bootstrap → react_commit → paint_wait → ready_call`。`before_providers` 包含 HTML/JS 加载、依赖模块执行与 Next 启动；`render_to_init` 包含 React 调度到初始化前的等待；`bootstrap` 包含身份解析、遥测延后注册与 profile hydrate；`react_commit` 是启动副作用结束到就绪 effect 的等待，**不是纯 hydration CPU 时间**。只有同一次完整、顺序合法的八段可相加；缺失、非有限、逆序数据不补 0。
- 额外解释性阶段 `document_ttfb` 从文档导航零点到 HTML 首字节（包含连接/请求/服务端等待），`document_download` 为 HTML 接收时长；`next_script_fetch_union` 为 Providers 模块就绪前已完成的同源 `/_next/static/*.js` 资源加载区间并集，`last_script_to_providers` 是最后这类响应结束到模块就绪的间隔。HTML 流式返回与脚本并行加载可重叠，这四项**不能叠加到连续八段**，也不证明脚本均在关键路径。最多检查资源缓冲的前 128 条并显式带 `resources_truncated`；摘要只有时间、数量、传输字节。`script_zero_transfer_count` 不是缓存命中率，0 字节可能来自缓存或其他浏览器交付方式；资源缺失也不能证明没有下载。
- 原有两项总耗时与 ready 调用顺序不变；分段计算和上报通过 ready 后的单次异步任务执行，不等待收集或上报，失败安全降级。原有后台/提前离开样本排除规则不变。新数据最多每份文档一次；ready 前离开、JS 未执行或计时 API 缺失仍有观测盲区，不能冒充覆盖全部打开次数。
- 成功进入耗时分布且框架耗时 ≥5000ms 时，额外记录一条 `miniapp_startup_slow` info 事件，`contexts.startup` 同时包含该次所有已知阶段和导航/资源摘要，统一 fingerprint；不依赖 transaction 采样。`beforeSend` 对这类事件使用字段白名单，删除 SDK 合并的 user、request、breadcrumbs、extra、trace、Replay 和其他上下文；其他事件处理不变。不采集资源 URL、用户身份、initData 或正文。分段指标全量；慢事件只覆盖 ≥5s，不扩大已有 trace/Replay 会话采样率。
- 查询：在 Sentry Metrics 选 `startup.stage.duration`，过滤 `environment:production`、目标 `release`、`telegram_ready:sent`、`definition:startup_phases_v1`，按 `stage` 分组显示 count/p50/p95，可加 `startup_bucket:slow`。UI 搜索字段是 `environment`/`release`（SDK 内部属性仍为 `sentry.environment`/`sentry.release`）。在事件中搜索 `miniapp_startup_slow` 查看同次 `contexts.startup`；**不能把各阶段 P95 相加，也不能用跨版本总体与旧版少量样本声称优化幅度**。总耗时不变而 before_providers 高时，结合 TTFB、资源并集和末资源间隔继续区分网络与客户端启动；只据摘要不宣称精确 JS 执行或原生遮罩消失时间。
- 复用 `page-tracker.test.ts` / `sanitize.test.ts` 覆盖并行资源、合法零值、缺失/逆序、StrictMode、单次/慢阈值、异步上报、后台排除和 SDK 附加字段过滤。上线后仍需用 Telegram 真机验证 ready、阶段指标与慢事件实际接收；本地通过不代表生产已启用。回退本次前端提交即可停止新增指标/事件，保留原启动总耗时。

## 轻量HTML开屏与4秒预算（2026-10-30，本地待发布）

RootLayout的自包含inline启动脚本直接运行于HTML解析阶段，不走Next script队列；要求CSS token、内容框架和主导航实际可见并获得绘制机会。仅`/watch`、`/characters`、`/dramas`启用早期路径（`/` 在服务端 307 到 `/characters`），其他入口保持原完成条件；视频流框架复用DramaHomeFrame；不读取身份/storage，不发业务请求、不改变React DOM；业务接管前阻止静态框架链接整页跳转，保护尚未缓存的启动上下文。Android/iOS原生ready沿用SDK对应的native transport；普通浏览器/iframe/桥接失败或无框架的深链交给SDK兜底，已发送回执去重。CSS/框架未就绪的探测前台最多15秒，后台/离页样本不进耗时分布。

主指标起点与单位不变，HTML路径`measurement=html_post_render_frame`，补报取实际时间戳；`startup.budget`只在有效样本记录`within_4s|over_4s`。目标P95≤4000ms，辅助率严格>4000ms，恰好4000ms达标。v2阶段`definition=startup_phases_v2`的slow为>4000ms，历史v1的≥5000ms语义不改；HTML就绪可能早于Providers，阶段不再是主耗时的连续分解，逆序段省略。不得拿资源并集或分组P95相加。

Sentry错误捕获、Metrics、脱敏与日志保持，BrowserTracing在首屏load/idle或现有4秒兜底后动态安装，采样不变；这会减少早期trace细节，且Next SDK可能仍把Tracing编入公共chunk。现有业务资源/请求/预取策略保持。复用既有Vitest及`@startup`验证JS阻塞时先ready、后业务与通知去重；真机/线上另验。冻结基线、查询和发布比较见[开屏优化说明](../../../../docs/miniapp-startup-performance.md)。

## Vercel 部署

- Frontend 部署 Vercel，配置见根/包部署文件和 `next.config.mjs`；`NEXT_PUBLIC_*` 都是公开值，secret 不得使用此前缀。
- Next.js 只把**静态成员访问** `process.env.NEXT_PUBLIC_*` 内联进客户端包；经 `const env = process.env` 再读属性时，Preview/生产 bundle 里永远是 `undefined`。
- Preview/production 的 `NEXT_PUBLIC_API_URL` 必须指向匹配 Backend。Feature PR 按 `VERCEL_GIT_PULL_REQUEST_ID`（或自定义环境名 `pr-{n}`）1:1 指向 `https://stminiapp-pr-{n}.up.railway.app`，构建时覆盖 Preview 共享变量里上一轮 PR 的残留值；`dev` 分支指向 development，production 指向 production。构建采用 standalone 并转译 shared。环境变化同时验证 CORS、Telegram Bot WebApp URL、Sentry release/source maps。
- Feature/fix/release 等分支默认不出 Vercel 预览（`scripts/vercel-ignore-build.sh`）：需要验收时在最后一个提交信息带 `[preview]` / `[preview:frontend]`，或在 PR 打开后运行 `pnpm vercel:preview frontend`；`main`/`dev` 按依赖目录变化自动构建。
- 数据库 migration 和 Backend 部署与 Frontend 解耦；契约演进遵循兼容 producer-first 顺序。
- 发布前 `build` 必须通过；发布后 smoke test 冷启动落地页（/ → /characters）、视频流 /watch、health/API、聊天、支付回跳并监控错误率。回滚 Vercel deployment 时确认 Backend/契约仍向后兼容。

## 首 token 同步提交与超时阶段（2026-11-02 候选）

SSE第一个有效正文或已启用思考token在`flushSync`中执行既有增量回调，使React18不把它继续合并进后续缓存帧；只执行一次，后续仍按帧攒批。不把`onFirstDeltaReceived`当交付成功，成功仍由匹配request/revision的layout commit决定；6秒后commit仍为超时，后台/离页/停止保持独立结果。

复用每轮一次Faro终态的有限`first_token_stage`：`awaiting_start`表示客户端尚无start身份，`awaiting_token`表示有start但无有效token，`awaiting_commit`表示已接收而未提交，`committed`表示实际提交成功。它只说明客户端阶段，不能直接推断供应商或网络根因；历史缺字段保持未知，不能填0。字段通过现有白名单，无身份/正文/额外请求/Supabase写入。

回归：思考/正文共享首片标记、首片同步与后续合批、6秒边界/迟到不可改成功、脱敏导出，以及既有`@chat`的同批文字后报错、滚动到历史和单次回报。真实服务端到客户端差异仍须上线后观察；成功者分位数下降不能替代无字超时比例。

## HTML 首字节等待诊断 v1

- `collectStartupDetails()` 仅扩展 `details`，通过 `STARTUP_DETAIL_FIELDS` 复用 `sanitizeStartupDiagnostic` 的数值白名单；`navigation_diagnostics_version=1`。新字段只进入既有 `miniapp_startup_slow.contexts.startup`，不添加 `STARTUP_STAGE_NAMES` 或新指标调用，不改变ready、采样、每文档去重和 `startup_phases_v2`。入口、业务请求与预热调度不变。
- 采集原始 fetch/DNS/connect/TLS/request/redirect/worker 偏移，保留已有response偏移；新增 `document_pre_fetch/fetch_to_dns/dns/dns_to_connect/connect/connect_to_request/request_wait/tls`。前七段只在完整有序时分解 `document_ttfb`；TLS属于connect，禁止重复相加。请求到首字节包含网络等待，不能标为纯服务器处理。
- 缺失、非有限、负数、晚于观测时间或逆序段不填0；合法0保留。TLS仅在secureConnectionStart>0且位于connect区间内时计算。重定向零值与连接零时长不能证明无重定向/无失败重试；大空档只定位区间，Android WebView NetLog进一步判因。
- 复用ready后既有回调，不加timer/listener/await/存储/网络/flush；固定20个新增数值字段、增量预算2KB，目标安卓机新增计算P95≤1ms，并核对关键JS/API发起及业务展示无退化。不能仅凭ready后异步推断无业务影响。
- 既有 `page-tracker.test.ts` 补完整分解、长空档、复用/零值、缺失/乱序/异常、旧stages一致与上报次数/时序；`sanitize.test.ts`覆盖新字段保留及身份/URL剥离。自然生产P95仍看原指标；TEST必须以实际收到事件字段为准。
- 2026-11-03本轮用户明确要求跳过本地验证、直接提交推送；上述用例仅编写，性能、测试/构建、真机和Sentry实收均未验证。字段清单、查看入口及抓日志步骤见 [`miniapp-startup-performance.md`](../../../../docs/miniapp-startup-performance.md#html-首字节等待诊断2026-11-03)。
