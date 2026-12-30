# Admin：坑与边界

- 切换环境要同时换 API 地址、Supabase 会话和缓存；旧环境迟到的响应不能覆盖新环境的画面，否则会对着测试数据改生产。
- 写操作不自动重试。结果未知时先查线上的权威值，再决定要不要重发；发布后重新读取，不拿本地草稿当结果。
- 发布、回滚、赠送、删除、上下架要防重复点击并二次确认。
- 没有 React Router 和 React Query，Refine 只用在最外层；沿用现有的 helper 和页面切换方式，不为一个页面引入新栈。
- 富文本规则里 source 是可编辑的真相，artifact 是发布产物，不要反向编辑。
- 加配置、页面或管理接口时，调用代码放 `packages/admin-client` 并同步 CLI，做法见 `packages/admin-cli/README.md` 的「维护」一节。
