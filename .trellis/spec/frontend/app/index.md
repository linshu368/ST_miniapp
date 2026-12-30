# Frontend：坑与边界

只记代码里看不出、照直觉写会出错的地方。Mini App 用 Next.js，Web 用同一套页面的 Vite 装配，两边都要能跑。

## 安全边界

- Telegram 和安卓壳会把原生接口注入所有子窗口，所以创作者写的脚本只能跑在 `lib/advanced-chat/frame-script.ts` 的双层沙箱里，收到的消息只有高度和复制两种。改它要跑 `packages/ui-tests/tests/advanced-frame.spec.ts`。
- 作者的 CSS 限定在 `#advanced-chat` 里，HTML 片段先过 DOMPurify。
- Session Replay 的画面可以有聊天正文（隐私负责人批准过的例外），事件、日志、URL 和标签不可以。`pay_url` 只短期放 sessionStorage，且只接受 https。

## 旧 WebView 与移动端

- 旧 WebView 没有 `crypto.randomUUID`、`Array.findLast`、`AbortSignal.timeout`。生成 id 用 `createUuid`，请求超时用 API client 的 `timeoutMs`。
- 存储被禁用时，光是读 `window.localStorage` 这个属性就会抛错，要放进 `try`。
- iOS 上靠 `onBlur` 关菜单会吞掉菜单项的点击，Chrome 里测不出来。
- 键盘压缩可视高度时，即使没有新输入也要重算输入框高度。`fieldset` 默认会撑宽整页，加 `min-w-0`。
- 输入法组字期间不提交。异步提交成功后只清提交时那一版草稿，不清用户后来写的。

## 聊天流式

- 首字用 `flushSync` 提交，否则 React 会把它并进后面的帧，用户看到的首字变晚。
- 流式过程中不跑后处理，终态一次性交给 `ReplyRenderer`。
- 每个 SSE 回调都要核对请求和会话身份，否则切走会话后旧回复会写进新会话。
- 本地没有在途请求不代表会话空闲，另一台设备可能正在生成，要看服务端状态。

## 数据与缓存

- 缓存 key 带上当前用户和会话；预取要用和正式请求一样的 key，不然白取。私人推荐和错误响应不进公共缓存。
- 已经聊过的会话绑定了角色版本，不能拿大厅的最新摘要顶替。
- 只在 API client 层自动重试 GET，且只重试一次；POST 不自动重试。请求期限要覆盖排队和读响应体。
- 预热不要调用会写库的 GET。
- 大厅列表 `GET /api/lobby-characters` 由 Next 服务端代理，日志在 Vercel，只看 Railway 会漏。
- 版本 2 的旧前端对功能开关列表严格校验，多一个就整份解析失败，做法见 `guides/index.md`。

## 入口与导航

- 根入口用 rewrite，不用重定向。`replaceState` 不要传带 `__NA` 的旧 state，Next 会跳过同步。
- 不 reload 已经去掉身份参数的 URL，身份会丢。
- Telegram 的 ready 在 HTML 阶段由内联脚本发出，不等 JS 下载完。

## 支付

- 打开外部支付前先记下 pending。用户回来的信号靠 visibility / focus / pageshow，不能只等 URL 参数。
- 安卓的支付页在原生弹层里，网页的 visibility 不变，要听 `st_android_payment_*` 和 `st_app_resumed`。
- pending 和用户离开都不是失败，不要提示支付失败。

## 性能口径

- 各阶段的 P95 不能相加。失败、离开页面、没有样本都不补 0；只看成功样本会偏乐观。
- 本地模拟数据和 Chrome 设备模拟不代表真机。

## 构建

- `process.env.NEXT_PUBLIC_*` 只有写成完整的静态成员访问才会被替换。
- Windows 上 Next 清理 standalone 会顺着 junction 删掉依赖，所以构建走 `scripts/build-miniapp.mjs`。
- 页面测试第一个用例常因冷编译超时，预热后再跑一次再判断。
- Web 的 Vercel 项目路由规则在 Vercel 上单独登记，用 API 发布不会自动读 `vercel.web.json`。
