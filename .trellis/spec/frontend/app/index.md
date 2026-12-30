# Frontend：坑与边界

只记代码里看不出、照直觉写会出错的地方。Mini App 用 Next.js，Web 用同一套页面的 Vite 装配，两边都要能跑。

## 安全边界

- 创作者写的脚本只能跑在 `lib/advanced-chat/frame-script.ts` 的双层沙箱里，改它要跑 `packages/ui-tests/tests/advanced-frame.spec.ts`。作者的 CSS 管到哪里、1rem 多大都照春水实测（`stage-css.ts`、`scope-css.ts`），别凭感觉改；HTML 片段先过 DOMPurify。
- Session Replay 的画面可以有聊天正文（隐私负责人批准过的例外），事件、日志、URL 和标签不可以。`pay_url` 只短期放 sessionStorage，且只接受 https。

## 旧 WebView 与移动端

- 旧 WebView 没有 `crypto.randomUUID`、`Array.findLast`、`AbortSignal.timeout`。生成 id 用 `createUuid`，请求超时用 API client 的 `timeoutMs`。
- 存储被禁用时，光是读 `window.localStorage` 这个属性就会抛错，要放进 `try`。
- iOS 上靠 `onBlur` 关菜单会吞掉菜单项的点击，Chrome 里测不出来。
- 键盘压缩可视高度时，即使没有新输入也要重算输入框高度。`fieldset` 默认会撑宽整页，加 `min-w-0`。
- 输入法组字期间不提交。异步提交成功后只清提交时那一版草稿，不清用户后来写的。

## 电脑宽屏

- 照手机写就行。电脑端（窗口宽 900 以上）只做加法：新页面自动得到左侧导航、居中内容、居中弹窗，见 `app/desktop.css`。想让某页在电脑上排得更好，再加 `pc:`；`pc:max-w-*` 会顶掉自动限宽。
- `pc:` 用插件变体定义，不能挪进 Tailwind 的 `screens`，否则现有的 `max-[350px]:` 会失效。
- 编辑页的手机预览画在内嵌窗口里（`device-frame.tsx`）。预览会用到的组件不能写死 `window`、`document`，也不能用 `instanceof HTMLElement`，要从元素的 `ownerDocument` 取。
- 电脑端平时不测，改了外壳或编辑页跑一次 `pnpm test:ui:web --project web-desktop --grep @desktop`。

## 聊天流式

- 流式过程中不跑后处理，终态一次性交给 `ReplyRenderer`。
- 每个 SSE 回调都要核对请求和会话身份，否则切走会话后旧回复会写进新会话。
- 本地没有在途请求不代表会话空闲，另一台设备可能正在生成，要看服务端状态。

## 数据与缓存

- 缓存 key 带上当前用户和会话；预取要用和正式请求一样的 key，不然白取。私人推荐和错误响应不进公共缓存。
- 预热不要调用会写库的 GET。
- 大厅列表 `GET /api/lobby-characters` 由 Next 服务端代理，日志在 Vercel，只看 Railway 会漏。

## 入口与导航

- 根入口用 rewrite，不用重定向。
- 不 reload 已经去掉身份参数的 URL，身份会丢。
- Telegram 的 ready 在 HTML 阶段由内联脚本发出，不等 JS 下载完。

## 支付

- 打开外部支付前先记下 pending。用户回来的信号靠 visibility / focus / pageshow，不能只等 URL 参数。
- 安卓的支付页在原生弹层里，网页的 visibility 不变，要听 `st_android_payment_*` 和 `st_app_resumed`。
- pending 和用户离开都不是失败，不要提示支付失败。

## 测试与部署

- 页面测试第一个用例常因冷编译超时，预热后再跑一次再判断。
- Web 的 Vercel 项目路由规则在 Vercel 上单独登记，用 API 发布不会自动读 `vercel.web.json`。
