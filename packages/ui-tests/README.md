# 移动端预览与固定验收

Web/H5 复用本目录的场景与真实业务页面：`pnpm preview:ui:web` 启动 Vite 3120/3121，`pnpm test:ui:web` 在 3130/3131 验证登录、游客先聊 5 轮（`--grep 游客先聊`：选游客进对话、第 6 句本地拦下、注册后原对话自动发出；游客身份用 Cookie `preview_guest`）、失效 Telegram 启动、跨标签退出与多端策略（`@surface-policy` / `web-policy-custom`：按身份收敛入群/邀请入口、动态 TabBar 裁剪、`redirect`/`placeholder` 路由守卫）以及 Android 原生壳与更新弹窗（`@android-surface` / `android-shell-required` / `android-shell-optional` / `android-update-error`：模拟 Capacitor 桥验证 `surface=android` 宿主识别、游客入口、强更不可关闭弹窗与 R2 链接打开、弱更 24h 冷却、更新接口 500 静默降级、根路径返回键双击提示与 `mijing://payment-return` 回跳），覆盖 390px、320px 与 1440px。真机网络下载、APK 签名覆盖安装、支付宝/微信拉起、10s 坏包自动回滚与真实 P95 仍以真机验收为准。PowerShell 扩大既有业务回归：`$env:ST_WEB_REGRESSION='true'; pnpm test:ui:web --project web-android`，也可选择 `web-narrow` / `web-desktop`。Next 无 JS 文档和原生 TG 返回仍用原 `@startup` / `Telegram原生返回` 分组。认证数据均为虚构，不能证明真实邮件、支付、供应商、系统键盘或 P95；发布注意事项见 [Web 版设计](../../docs/architecture/web.md)。

视频消费明细复用 `spending-video` 场景和 `@profile @wallet-spending`：虚构的同任务预扣/退款分别显示 `-40.5`/`+40.5`，读取前后模拟余额不变。可用 `pnpm test:ui --grep '@wallet-spending'` 后续复验；2026-11-18本轮用户免本地UI，已停止已启动的验收，未记录通过，不替代真实扣费核账。

影像广场复用 `pnpm test:ui --grep '@image'`：`image-masonry`为60条虚构图片/视频的三页横竖比例目录，覆盖320/390px稳定追加、媒体/最新筛选、宽屏固定两列、列表零清单/分片与旧游标仅一次恢复。它不替代真实Stream、Telegram或生产P95；口径见[广场运行说明](../../docs/media-plaza-feed-ranking.md)。

冷启动专项复用 `pnpm test:ui --grep @startup`：root 返回 200、cookie 分流、启动脚本阻塞/恢复、参数先捕获、邀请绑定、单文档/无额外落地页 RSC、无 hydration 错误及浏览器返回/刷新。邀请 fixture 只返回普通存量账户的 `not_new_user`/无效码终态，不建立真实关系；不会替代生产新用户奖励幂等与 Telegram Android/iOS 真机性能验收。首次 dev 编译超时保留 trace，等待常驻预览预热后复跑。

状态面板「立即更新」收费复用 `pnpm test:ui --grep '@status-refresh'`：`memory-panel` 验证按钮不带价、小问号价格气泡、第一次弹说明卡且不发请求、Esc 先关卡片再关面板、看过后直接更新（390/320px）；`memory-panel-low` 模拟 402 余额不足，底部「星尘不够了 · 去充值」跳充值页并带 `returnTo` 与 `required=6`。真实扣费与幂等由 `bash scripts/test-status-refresh-charge-migration.sh` 和 TEST 接口验证。

工具箱「对话设置」复用 `pnpm test:ui --grep '@chat-tools'`：我的人设、补充设定、状态栏用虚构数据（`fixtures/chat-tools.ts`），覆盖卡头展开、小问号说明与离开即存；AI 生成状态栏不在模拟范围。

角色卡试聊复用 `pnpm test:ui --grep '@creator-test'`（`fixtures/creator-test-chat.ts`）：`creator-test` 是自己的私密卡「雾港来信」，覆盖编辑页「试聊」入口（新卡先保存、缺开场白先补并定位）、引擎只列畅聊、「自定义 · 仅试聊」改了只随试聊请求带上且不改平时配置、可「恢复成平时的」、回编辑页改背景后「改了「背景」」从头再聊；`creator-test-full` 打开就是聊满 8 轮的一段，覆盖满轮卡片、删一轮与清空的 4 秒撤销及真正提交。试聊会话照常走已有会话接口，满 8 轮再发返回 409 `creator_test_round_limit`；真实免费、上限口径与列表排除由后端测试和 TEST 接口核对。

续章复用 `pnpm test:ui --grep '@continuation'`（`fixtures/continuations.ts`）：`continuation` 是和「林间旅人」聊了 44 轮的会话，`continuation-short` 只有 37 轮，`continuation-publish-error` 第一次发布失败。覆盖不换封面不能发布、公开轮数与带上的设定、「15%」角标点满 3 次消失、失败重试用同一请求号、底卡详情进续章再接着玩、「TA 还这样玩」点上与换回、大厅分类只看续章、搜索混排与作者空间、链接直接打开、我的创作改名与撤回、文风偏好多套。快照、名字替换、隐藏轮和 15% 入账都在数据库函数里，模拟接口证明不了，看 `scripts/test-continuations-migration.sh` 和 TEST 实测；AI 生成封面不在模拟范围。

对话页画图复用 `pnpm test:ui --grep '@chat-image'`（`fixtures/chat-image.ts`）：`chat-image-intro` 入口引导的卡片与带字按钮、`chat-image-intro-last` 看够 30 条退场；`chat-image` 点图标后 3 秒出图，覆盖边画边发消息、图加在回复下面、正在读的字不被顶走、看大图与一句话重画；`chat-image-retry` 第一次没画出来、再点成功；`chat-image-refused` 判为不能画后按钮收起；`chat-image-low` 余额不足跳充值。真实判断、出图、扣费与免费次数看 `scripts/test-chat-reply-images-migration.sh` 和 TEST 实测。

昼夜复用 `pnpm test:ui --grep '@theme'`：「我的」页头图标一点即切、重开仍在、冷启动最早几帧不闪黑、进出剧场始终深色、存储不可用仍能切；覆盖 390/320px。Telegram 顶栏与底栏颜色需真机核对。

大厅两个分区复用 `pnpm test:ui --grep '@lobby-zones'`（`fixtures/lobby-worlds.ts`，场景 `lobby-rotation-worlds`）：示例大世界卡的名字按真实长度（多是一整句话），改卡片排版要用它看，别用短名；覆盖切换不挪字、各自记住位置、重开与聊完返回、搜索混排、390/320px。

高级创作复用 `pnpm test:ui --grep '@advanced'`（`fixtures/advanced-card.ts`）：导入、编辑、发布、引导页开局、作者的样式和网页、继续剧情、续写与聊天设置；发「照着回复：……」会原样作为回复，用来验证各种 HTML。`@advanced-frame` 用已知的绕法验证作者脚本碰不到原生接口，改 `frame-script.ts` 必须跑。Telegram 和安卓壳注入的真实接口仍需真机核对。

聊天外观复用 `pnpm test:ui --grep '@chat-look'`：工具箱「界面设置」里的背景、采光、适用范围与字号即时生效，重开仍在，坏图只提示一句；覆盖 390/320px。真实相册（HEIC、超大图）、Telegram 键盘与跨域封面取样需真机核对。

聊天读取与虚拟滚动优化继续复用 `@chat` / `@roleplay`：`@chat-history` 在禁用 `Array.findLast` 的页面中连续翻完 200 轮，核对单帧挂载行数有界、步进扫完全部 200 轮无遗漏/重复并保留草稿；`@chat-virtual`（覆盖 390/320px）复用 `chat-branch` 场景验证首屏贴底、DOM 行数与单份 `ReplySharedStyles` 有界、上翻历史阅读锚点保持、`ChatScrollRail` 虚拟进度条拖选跳轮、切换正文字号重测无行重叠、滚离视口编辑行钉住及贴底流式跟随。数据库投影、真实首字与 Android/iOS P95 另由 PG17/正式环境验收，页面 fixture 不替代这些证据。

支付没付成功的引导复用 `pnpm test:ui --grep @payment-retry`：`recharge-retry` 场景关闭自动到账，订单停在等待支付，验证订单页引导卡（网络建议、换渠道带套餐、两笔未付后联系客服）、同套餐同渠道再点支付的「继续支付 / 重新下单」弹窗（继续不新建订单）、Android `st_android_payment_closed` 信号触发引导与过期单客服入口；覆盖 390/320px。真实收银台、Telegram 外链回切与 Android 原生弹层关闭仍需真机核对。

日常页面修改先复用本环境。真实 Next.js 页面、React Query 和 SSE consumer 照常运行，API 由本机虚构数据提供；无需数据库、Telegram 登录、支付或模型密钥。不是生产联调环境。

## 快速开始

仓库根目录运行，Node >=22，pnpm 9：

```bash
# 首次安装，以后锁文件未变化可跳过
pnpm install --frozen-lockfile
pnpm test:ui:install

# 保持运行，页面源文件修改自动更新
pnpm preview:ui
```

场景选择：[http://127.0.0.1:3121](http://127.0.0.1:3121)。选择状态后进入真实页面；也可直接打开 [http://127.0.0.1:3120](http://127.0.0.1:3120)。浏览器 MCP / Codex 内置浏览器均可访问同一入口，不需要逐次写临时浏览器脚本。

多工作区并行预览可使用 `ST_UI_APP_PORT=3150 pnpm preview:ui`，前端使用3150、场景/API使用3151；省略时仍为3120/3121。自动验收 `--test` 始终使用3130/3131，不受该变量影响。

若共享MCP浏览器提示已被其他会话占用，不终止他人的浏览器。独立MCP实例可使用官方 `--isolated` 模式；也可直接用内置浏览器查看预览、用上述固定命令验收。回归测试使用独立浏览器上下文，不依赖共享MCP浏览器的登录或锁状态。

首次访问新页面仍需要 Next 编译；日常让服务保持运行，后续修改热更新。Ctrl+C 停止自己的前端和模拟服务。端口占用时报错，不终止未知进程。模拟接口或场景数据修改后重启预览一次。

## 按修改范围运行

```bash
pnpm test:ui --grep @profile       # 签到、VIP、充值与社群展示
pnpm test:ui --grep @recharge      # 充值金额、到账确认、失败恢复、VIP回流和窄屏
pnpm test:ui --grep @roleplay      # 角色发现、进入对话与返回
pnpm test:ui --grep @chat          # 深度思考、回复偏好、多行输入、余额不足
pnpm test:ui --grep @growth        # 进群礼券送免费畅聊：13 轮与新人体验刚结束两种文案
pnpm test:ui --grep @onboarding    # 新人主线、编辑分支引导、跳过、旧用户与失败降级
pnpm test:ui --grep @messages      # 消息中心：分类红点、全部已读、14 天前整组收起、返回保留分类与展开
pnpm test:ui --grep @continuation  # 续章：分享、接着玩、搜索与作者空间、我的创作管理、文风偏好多套
pnpm test:ui --grep @chats         # 对话页：分组标签、挑选放入、移到分组、按角色归拢与整组操作、搜索翻页、管理批量删除
pnpm test:ui --grep @image         # 同款、设置、生成、失败、保存原图入口
pnpm test:ui --project=android    # 390×844，全部固定流程
pnpm test:ui --project=narrow     # 320×568，关键布局流程
pnpm test:ui                     # 两种尺寸全部已配置流程
pnpm test:ui:report              # 可视化结果、截图、请求摘要、失败 trace
pnpm test:ui:fixtures            # 模拟服务本身的协议与隔离检查
```

自动检查自行启动并关闭3130/3131，不会重置手动预览3120/3121。连续复跑时可先运行 `pnpm preview:ui --test` 保留自动检查环境，随后命令会复用；用例会校验服务标识和工作目录。分别使用 `.next-ui-preview` / `.next-ui-test` 缓存，不覆盖普通 `.next` 构建。

每套环境一次一个场景，自动检查 workers=1、每轮重新初始化。运行自动检查时勿手动操作3130，也不要用 `--workers` 增加并发；需要并行时先设计独立状态。

## 固定场景

| 场景                | 用途                                             |
| ------------------- | ------------------------------------------------ |
| `standard`          | 普通用户、可签到、VIP引导、基本聊天与影像路径    |
| `vip`               | 会员身份、签到150、充值与续费展示                |
| `checked`           | 今日已签到、不可再次领取                         |
| `checkin-error`     | 点击签到失败、保留重试、模拟余额不变             |
| `vip-error`         | 权益读取失败，收益未确认时不显示引导             |
| `community-joined`  | 已确认加入及领奖，入口隐藏                       |
| `empty`             | 角色、会话及作品为空                             |
| `chat-slow`         | 发送后先展示思考，正文出现时折叠                 |
| `chat-error`        | 发送后流内失败与重试入口                         |
| `no-balance`        | 聊天/图片余额不足反馈                            |
| `image-error`       | 触发生成后失败，保留重试且不扣模拟余额           |
| `image-pending`     | 触发生成后保持进行中，可返回看记录               |
| `messages`          | 消息中心：两个分类各有近期未读与 14 天前的旧消息 |
| `creator-test`      | 角色卡试聊：自己的私密卡，从编辑页进试聊         |
| `creator-test-full` | 角色卡试聊：这一段已聊满 8 轮                    |

`fixtures/data.ts` 是场景与初始数据入口。金额仅为验收示例，不同步线上配置或用户资料。不要将 token、initData、生产响应、聊天或数据库导出放进 fixture / trace。聊天中的语音与附图仅提供静态配置和空记录，本轮不模拟它们的生成。

### Surplus Intelligence 聊天

`pnpm test:ui --grep '@surplus'` 复用 `chat.spec.ts` 的390/320尺寸及既有HTTP/SSE服务。`chat-surplus` 提供完整平台名称 **Surplus Intelligence**、内部 `provider=surplus` 和虚构 `provider_model_id=preview-surplus-text`，验证目录展示、发送、重生成、取消与刷新恢复。`chat-surplus-fallback` 模拟慢主调用后由现有 OpenRouter 模型交付，验证一次发送、回复保留和用户选择仍为 Surplus。

fixture 不连接 `api.surplusintelligence.ai` 或其他供应商，模型ID与正文均为本地虚构数据。这里验证真实页面消费公开DTO/SSE的行为，不能证明真实供应商路由、调用明细落库或一次扣费；这些由后端、隔离数据库及目标环境验收承担。

## 扩展方式

1. 优先在已有分组增加断言，复用 `tests/fixtures.ts` 的场景重置、网络检查和报告。
2. 新状态加在 `fixtures/data.ts`；新接口在 `fixtures/server.ts` 用 shared DTO/schema 适配。不要另起临时 mock。
3. 未实现接口返回 `501 preview_route_missing`，并使自动检查失败。不要用通配空响应或真实后端兜底。
4. 用 role、label、placeholder 定位；等待可观察结果，不固定等待秒数。布局检查关键按钮和横向溢出。
5. 日常按组检查，本工具不自动加入每个PR的完整CI；发布继续遵守既有质量门禁。

## 覆盖边界与清理

验证链路是浏览器 → API请求 → 模拟HTTP/SSE → 真实页面反馈。模拟余额仅验证UI同步，不证明真实记账、OpenRouter/Venice请求参数或支付回调正确。手机尺寸模拟不会产生安卓系统输入法，也不能证明Telegram原生保存、相册权限正常；这些继续专项验收。

既有Vitest、后端计费/并发/SSE/迁移测试有独立覆盖，保留。旧临时UI fixture及浏览器脚本只有在相同行为被接替且实际跑通后才清理；历史截图和验收记录不随意删除。

`output/playwright/` 的结果、日志、截图、trace、HTML报告及Next缓存均不提交。最新报告覆盖旧报告，需要留证时先另存任务指定位置。

依据：[Playwright webServer](https://playwright.dev/docs/test-webserver)、[fixtures](https://playwright.dev/docs/test-fixtures)、[网络控制](https://playwright.dev/docs/network)。

## 导航与个人中心

公共导航适配沿用 roleplay.spec.ts 的 `@navigation @layout`：五入口在角色发现/对话、剧场、首页、影像、我的保持统一几何、选中状态和底部空间；首页纯净模式隐藏后退出恢复；末项/作品操作条不受遮挡；工作室、VIP/充值、消息和客服隐藏底栏且无空占位。可运行 `pnpm test:ui --grep @navigation` 复用390/320尺寸，客服空会话使用既有fixture协议，无外部服务依赖。

个人中心视觉验收继续复用 `@profile`：普通/VIP首屏手机截图，余额→签到→会员的层次与主要操作44px触区；保留真实模拟签到到账、两处会员引导、失败重试、社群领奖隐藏与充值跳转。导航可见名称为「AI短剧」「创作」，内部剧场/影像广场业务和路由不变。

## 充值页精修

复用 `profile.spec.ts` 的 `@recharge`：390/320尺寸的双列金额/单套餐全宽、不预选套餐、总到账/含赠送/实付、固定付款栏、客服与说明可达；保留渠道/下单参数、失败后的选择、VIP嵌套回流。金额全部为虚构示例，POST订单固定模拟失败，不发生真实付款。

- `recharge`：四档虚构套餐与VIP搭配展示。
- `recharge-checkout`：本地虚构下单、桥接跳转拦截、回跳轮询到账与过期订单重试（含支付宝/微信双渠道，并校验 `POST /api/payment/telemetry` 契约）。
- `recharge-error`：加载失败，保留重试与订单入口。
- `recharge-empty`：空套餐，不可下单。
- `recharge-unavailable`：全部支付渠道关闭时禁止下单。

支付全链路与遥测验收复用 `@payment-flow` / `@android-payment-flow`（`pnpm test:ui --grep @payment-flow` 与 `pnpm test:ui:web --grep @android-payment-flow`，同步纳入 `pnpm test:ui --grep @recharge` 与 `pnpm test:ui:fixtures`）：覆盖 390px/320px/1440px 下星尘充值与 VIP 月卡下单 → 桥接链接交接 → `sessionStorage` 计时元数据落盘与终态清理 → 回跳轮询「正在等待支付」到「支付成功」→ 过期订单重试恢复，以及 Android 原生壳 Capacitor `Browser.open`/`Browser.close` 与 `mijing://payment-return` Deep Link 回跳到账。全部为本地虚构订单与拦截桥接页，不替代真实支付宝/微信 App 唤起、跨境网络超时与线上三端 P95 验证。

充值收益展示复验同样运行 `@recharge`：到账字体明显大于卡片价格，赠送独立展示，配置原价后显示原价差额，缺少原价不编造省额；390/320布局不会横向裁切。`recharge`中¥36/¥88/¥168为本地演示原价，与线上配置无关。

首字 v4 回归复用 `@chat`：滚动到旧消息时首字仍交付、滚回不二报；`chat-partial-error` 模拟文字与错误同批返回，验证已到文字保留与首字成功、刷新恢复。该场景仍完全使用虚构数据，真实超时免扣由SQL/TEST接口专项验证。

## 角色互动

角色点赞、收藏数量和公开评论继续复用 `roleplay.spec.ts`，定向运行 `pnpm test:ui --grep @character-social`。`character-social` 提供首个角色已收藏、独立点赞数量和23条虚构评论；`character-interaction-error` 提供首次点赞/收藏写入失败，以及评论写入成功但响应丢失的场景。所有数据均为本地虚构数据，不连接真实评论或用户资料。

固定验收覆盖390/320手机尺寸：三个互动入口的44px触区、点赞/收藏独立及跨卡片/详情/聊天同步、评论直接打开且不跳转聊天、分页/发表/删除/举报、草稿在同一角色跨入口保留与不同角色隔离、关闭面板保留私人聊天输入、失败回滚与丢响应重试不重复，以及收缩视口时发送按钮可达。仍复用既有场景服务器、截图/请求诊断和失败trace；不另写临时mock或一次性验收脚本。

## 历史对话分支

复用 `chat.spec.ts`，运行 `pnpm test:ui --grep @chat-branch`。场景 `chat-branch` 提供200轮虚构聊天，`chat-branch-error` 模拟创建成功但响应丢失。按钮位于完整角色回复下，创建后自动进入独立新对话，原对话保留在现有对话记录列表；无额外“返回原对话”入口。

固定流程覆盖390/320尺寸的44px分支触区、向前分页、200轮回到第20轮、初始最多继承配置低水位（fixture为50）、分支再分支、继续聊/重答/刷新恢复、原对话与草稿隔离、同UUID重试不重复创建。继承内容为文字，原媒体和消费记录不复制；新生成继续使用已有功能。真实SQL原子性、计费事实不复制、权限与后续水位切换由隔离PostgreSQL专项验证，浏览器fixture不替代数据库和真实供应商验收。

### 回复点赞

复用普通聊天与「历史对话分支」，新增「回复点赞失败」状态。`pnpm test:ui --grep @chat-like` 验证390/320布局、紧凑操作按钮边缘可点、点亮/取消与刷新持久化、失败恢复/草稿保留、历史轮次、分支和重新生成不继承旧赞。全部基于本地虚构数据；SQL权限/固定版本/幂等继续复用 `bash scripts/test-conversation-branches-migration.sh`，没有另建临时脚本或真实扣费。

`pnpm test:ui --grep @startup` 关闭 JavaScript，验证首页、角色、短剧列表的初始 HTML 框架和五项导航，无业务 API 请求；不替代 Telegram 原生启动遮罩与 Sentry 生产指标接收验收。

## 签到零点更新

`pnpm test:ui --grep @profile` 复用签到到账、VIP引导、失败重试、已领保护和320px布局；`--grep @checkin-midnight` 用浏览器虚拟时钟验证停留跨零点后重新读取服务端资格。fixture返回稳定的实际领取时间及下一北京时间午夜，GET不会不断延长下次领取时间。真实发奖/并发另跑既有 `bash scripts/test-vip-billing-migrations.sh`，不使用线上账户试领。

创作大布局预览复用 `creation` 场景：`/creation` 展示两条创作通道和空间收藏，底栏保留角色、创作、中央刷剧、AI短剧、我的。图片视频仍为原 `/create`；角色编辑器现已接入下方固定验收场景。

### 角色创作固定验收

`pnpm test:ui --grep @creator` 复用现有移动端环境，覆盖必填/上传/私密发布/本人聊天/返回我的创作/可见性、生成封面回流、草稿恢复、发布失败重试不重复。场景 `creation`、`creator-save-error`、`creator-polish-partial` 可在场景面板切换。此环境均为虚构数据，资金、权限、版本固定另跑后端与隔离SQL回归；不代表生产数据库已迁移或真实供应商已生成。

角色创作预设复用 `pnpm test:ui --grep @creator-presets`：四套名称和折叠说明、多选不互斥、展开说明不自动勾选、自写内容并存、刷新恢复、提交只含预设ID与自写稿，以及390/320宽布局。预设全文存储在Backend静态文件中，不进入默认目录或浏览器静态bundle；展开说明后的「查看详情」按需读取同一份原文，以全屏纯文本展示。查看与关闭不会自动勾选。图片与视频广场顶部「返回创作」明确回到 `/creation`；角色发现页不再提供重复收藏筛选，收藏统一在 `/creation?tab=favorites`。

生成封面回流用例同时固定自写预设和模板选择的往返与刷新保留。创作首页/编辑器/详情弹层颜色已统一提亮，继续复用390/320布局验收。

`pnpm test:ui --grep @creator-tags` 复用 `creation` 场景：自定义标签的联想点选、ntr 点亮预设 NTR、逗号拆分去重、失焦补加、截断与 # 去除、× 删除、5/10 计数，私密保存后从「编辑」回来标签仍在。

`pnpm test:ui --grep @creator-continuity` 固定本轮连续性验收：候选收起/刷新/明确放弃、既有角色未提交修改找回、已保存草稿但发布失败后的刷新重试、载入最新版本前的恢复副本。`@creator` 原封面流程同时验证再次进入同一工作室；必填流程验证首缺项与点击定位。临时弹层/展开状态留在页面，正文草稿、候选与备份保存在本设备；正式角色和可见性仍走现有服务端，不为临时交互新增数据库表。

角色卡AI审核（本地开发，未部署）：`pnpm test:ui --grep @creator-review` 复用固定手机验收。公开/更新通过后静默返回我的创作；`creator-review-rejected` 用固定的未通过结论展示原因并保留原稿，修改重试可通过，已公开角色更新被拒绝时大厅仍保留旧版；`creator-review-unavailable` 模拟模型返回类型错误，严格解析失败不放行，用户可重试。私密保存跳过公开审核。结果始终使用shared的`approved:boolean + reason:string`严格结构，不通过用户输入中的关键词触发结果。模拟不调用真实模型、不修改生产角色或原有待审记录。

## 最近十轮消息编辑与删除

场景 `chat-edit` / `chat-edit-error`，运行 `pnpm test:ui --grep @chat-edit`。一问一答计一轮，覆盖最近十轮边界、双方就地编辑、取消、单条删除保留后续、刷新持久化、保存失败草稿恢复、390/320宽度与340px可用高度。测试不接真实模型或账单；数据库权限/分支冻结/并发复用 `bash scripts/test-conversation-branches-migration.sh`。删除返回不带正文的轮次占位用于边界计算，UI不展示它，不移动上下文窗口。

角色回复编辑保留底部独立按钮；用户编辑、分支和删除按消息类型收纳在底部更多菜单；`@chat-edit`同时验证删除的原位确认与取消、角色仅编辑正文以及富文本附加模块保留。

多个开发窗口同时验收时，用 `ST_UI_TEST_APP_PORT=3194 pnpm test:ui --grep @chat-edit` 指定独立端口（API为3195）。默认3130/3131不变，仍校验工作目录归属并拦截外部请求；同一工作目录不要同时启动两套自动验收。

## 同角色多段对话

场景 `chat-sessions` 复用 `chat.spec.ts`，定向运行 `pnpm test:ui --grep @chat-sessions`。包含两个同名默认会话、长自定义名、默认分支、继承自定义名的分支，以及置顶和当前状态。390/320尺寸验证创建日期区分且不回写标题、自定义名称完整保留、来源轮次、更多菜单不跳转、重命名取消/保存、置顶、删除取消及切换当前会话，并保留两张截图。PATCH/DELETE 仅操作本机虚构会话；此场景不更改生产接口、排序或分支逻辑。

## 角色评分口径

`pnpm test:lobby-ranking` 复用现有Vitest评分/排序/参数测试，并在自动创建且自动删除的本机PG17容器中执行真实统计SQL。需要Docker；不读取项目env、不连接远端数据库、不使用真实用户。覆盖首次接触前满24小时且10个有效轮次、边界、失败/空白/重生成去重、历史资格不追溯、跨窗口与R48观察期、零合格样本覆盖旧分。容量复验用 `ST_LOBBY_SCORE_BENCHMARK=1 pnpm test:lobby-ranking`，自动生成40万虚构轮次并报告EXPLAIN耗时。

这里改变离线评分，不改变页面；`@roleplay`仍负责大厅交互，浏览器mock不能证明评分SQL正确。推荐轮换继续复用下方的大厅场景。

## 前几屏优质轮换

`pnpm test:ui --grep @lobby-rotation`复用角色大厅，包含24小时边界、试聊返回不换批、手动换批/撤回、失败保留/丢响应同UUID、实际曝光、账号缓存隔离、下架保序与320/390布局。场景入口提供 `lobby-rotation`、`lobby-rotation-error`、`lobby-rotation-lost-response`；36张虚构卡，无生产连接。时间控制只在本机fixture中存在，模拟POST `/__preview/lobby`推进服务端时钟；生产API不提供该控制。

UI fixture轮换用确定顺序方便验证，不代表生产随机算法；`pnpm test:lobby-ranking`另跑真实生产算法/HTTP契约和一次性PG17，验证质量分档、曝光恢复、22候选相邻去重、旧证据、权限/迁移重放、CAS与独立连接并发。两种验收互补，之后功能调整直接复用这两个命令。

可选本地性能对照命令 `ST_UI_MEASURE_LOBBY=1 pnpm test:ui --project=android --grep @lobby-perf --repeat-each=6`。相同 662 张虚构角色、390×844 浏览器和已记住推荐标签的空缓存，依次打开推荐、进入首卡聊天并返回。只在两个本地 API 上施加 Chromium 的 80 ms 延迟及 256 KiB/s 上下行带宽。丢弃第 0 次 Next 开发编译预热，比较随后 5 次首卡能通过点击命中检测的中位耗时。不设绝对毫秒门槛。

每次 Playwright 附件 `lobby-perf.json` 记录可点击后再观察 700 ms 内的 API 请求数，推荐批次及目录的解码字节、含响应头的浏览器传输字节。图片、页面脚本不计入这两个接口的字节数。比较不同提交时分别启动独立检出和本地 fixture，使用相同探针、摘要字段与数据量。

## 创作数据验收

`ST_UI_APP_PORT=3180 pnpm preview:ui`，从 `/creation?tab=created` 点击「创作数据」或直接打开 `/creation/data`。`creator-data`、`creator-data-empty`、`creator-data-error` 三种场景固定；执行 `ST_UI_TEST_APP_PORT=3190 pnpm test:ui --grep @creator-data` 复用390/320移动验收，若端口占用请选择另一对空闲端口，不结束其他窗口服务。

生产组件消费真实鉴权API，预览通过同一shared契约从fixture server读取合成数据（`fixtures/creator-analytics.ts`）；示例只在预览显示标记。覆盖：首页3条/无翻页，全部作品/奖励/反馈服务端分页，首尾禁用，返回列表保留页码，多角色/周期/排序、0收入、空态、503重试、不泄漏后台规则说明。仅在展示接口断网失败时重试，不把失败当0。

统计SQL通过既有 `bash scripts/test-creator-characters-local.sh` 验证：无网络PG17、实际迁移、实际参数化查询；覆盖作者隔离、自用、私密卡、重复生成/分支继承、首次成功日期、北京跨日、多卡用户去重、真实到账/退款/抵扣、删除评论和分页。可用 `CREATOR_TEST_CONTAINER=已有隔离容器` 复用，不依赖Supabase或生产密钥。

本地验收不等于已连接或核验生产创作者数据；本轮不改扣费和奖励发放。

## 角色心愿墙

场景 `wishes` / `wishes-bounty` / `wishes-error` / `wishes-response-error`，从 `/wishes` 进入；`pnpm test:ui --grep @wishes` 复用既有手机验收。固定内容全部虚构，覆盖默认匿名发布（可切署名）、心愿悬赏（悬赏中筛选、悬赏最高排序、问号里的规则、托管发布、待分配红点、分悬赏后公开金额与评价）、我的心愿筛选、支持/取消、创作数据入口、已有作品回应、通知回到心愿、失败保留原稿、从心愿新建角色的来源恢复，以及已发布但回应失败时只重试关联和窄屏布局。卡片后续改私密时，公共墙隐藏回应入口。

`pnpm test:ui:fixtures` 同时验证 shared 响应、拒绝 private 提交、本人筛选隔离、重复支持/重复回应/创建重试和500字上限。浏览器 fixture 只验证真实前端与模拟HTTP的完整链路；真实数据库权限、事务和通知幂等继续由后端/隔离Postgres验证，不代表远端迁移已执行或真实用户已收到通知。

作者空间使用 `pnpm test:ui --grep @public-author-space` 检查分页、开聊返回及计数。只浏览两页应有两次作品请求，打开详情前没有逐卡或批量 social 请求。计数正确性与数据库迁移由 `bash scripts/test-creator-characters-local.sh` 在隔离 PostgreSQL 中验证。发布后分别观察作者空间 API 时延与 Android、iOS 页面可见耗时；本地 SQL 计时不代表线上 P95。

VIP 两项配置奖励复用 `@profile`：`vip-mixed` 场景每日签到按 120＋30、月卡按 2000＋1000 两项配置，页面只显示合计（150、3,000 星尘）；检查到账提示和窄屏布局（2026-12-09 起专项并入通用）。数据库原子发放由 `scripts/test-vip-billing-migrations.sh` 覆盖，页面模拟不代表真实支付验收。

## 新人主线引导

固定场景 `new-user` 从发现页开始，`new-user-replied` 直接查看第一轮后的编辑/分支提示，`onboarding-error` 验证资格读取失败仍可聊天；`standard` 是旧用户，无自动引导。`@onboarding` 覆盖390/320宽度、首次默认推荐、一键展开回复偏好、真实编辑/更多菜单衔接、无自动写入、跳过刷新、返场找对话。原 `@chat-edit`/`@chat-branch` 继续验证实际修改与分支行为。

进度按本机账号持久化，手动预览中刷新不会重播已跳过教程；仍可在聊天工具箱的“AI玩法助手”查看玩法手册与提问。自动用例使用独立浏览器上下文，可直接重复运行。这里的用户、对话及资格都是fixture，不访问生产数据；真机系统键盘与线上双端P95不由本地模拟代替。

创作邀请复用 `@creator-onboarding`：`onboarding.spec.ts` 的 `seedBasicGuide` 固定本机9/10轮和基础引导状态，`new-user-near-creator` / `new-user-creator-ready` 提供相应虚构账号/消息；手动切服务端场景本身不会覆盖浏览器已保存进度。覆盖重生成不加轮、9轮换卡不邀请、跨卡第10轮成功返场、冷进入/最新/未完成基础引导不显示、关闭刷新不重复、AI润色与预设只定位不写入，390/320尺寸。邀请额外接口请求数断言为0；测试fixture和真实计费完全隔离。

### 聊天回复反馈

`pnpm test:ui --grep @chat-dislike` 复用标准聊天与`chat-like-error`虚构场景，覆盖空反馈提交、首屏提交栏、320px/340px压缩视口、关闭保留草稿、失败重试、写入成功丢响应不重复、刷新读取已存原因说明。首屏不逐条读反馈，打开面板才查询。右侧按钮36px宽44px高，无点击圆形底色。真实权限、编辑/分支快照和用户级清理由`bash scripts/test-conversation-branches-migration.sh`在隔离PG17覆盖。本地fixture不连接生产。

## 对话页分组与整理（@chats）

`pnpm test:ui --grep @chats` 复用对话页 390/320 尺寸。场景 `chat-folders` 提供 32 段虚构对话（前 4 个角色各 3 段、2 个分组、若干只聊一两句与 30 天未聊），分组、搜索、快捷筛选、按角色归拢与批量接口由 `fixtures/chat-folders.ts` 按 Backend 同口径在内存实现；`standard` 场景只有 1 段对话，用于验证对话少时不出现工具。冷启动 `/` 按 cookie `st_landing` 落地对话页的跳转在 `@startup @navigation` 中验证。

## CORS 零预检与 Telegram 同站 Cookie 换票（@cors-preflight）

`pnpm test:ui --grep @cors-preflight` 与 `pnpm test:ui:fixtures` 复用 `web-auth.spec.ts` 与 `fixtures/product-auth.ts`：前者在真实浏览器跨端口（`127.0.0.1:3130 → 3131`）验证 Cookie GET 零 `OPTIONS` 预检、无自定义追踪头、POST 写操作保留追踪头，以及非 HTTPS Telegram 启动安全回退 `X-Init-Data` 不误发换票；后者验证 `POST /api/auth/telegram/miniapp-session` 签发、同号复用、切号覆盖与非法 `initData` 401 契约。生产 HTTPS 同站（`app.themijing.com` ↔ `api.themijing.com`）下 iOS WKWebView 的 `SameSite=Lax` Cookie 留存仍需真机核验。
