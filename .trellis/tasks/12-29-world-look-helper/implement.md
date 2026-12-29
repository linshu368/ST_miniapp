# 执行计划

1. **预览**：抽 `AdvancedStage`、拆顶栏和输入区的显示部分、`StagePreview`；引导页和美化换成它；删 `LookPreview`。跑对比用例直到逐项一致，并跑全部 `@advanced` 页面用例，确认对话页没变。
2. **接口**：契约、提示词、改动片段的解析与套用（单测：对不上、出现两次、整份、空内容）、路由与权限、台账 lane 迁移。
3. **编辑器**：输入框、进度、撤回、自动查、两处占位提示；页面用例覆盖成功、失败、撤回、连点、离开页面。
4. **批量验收**：20 句要求 × 三种宽度 × 昼夜 × 两档字号；15 万字的长内容；不达标先改提示词。
5. **发布**：TEST 真机 → 迁移 → 合入 main → 核对三端 → 同步 dev。

## 检查命令

- `pnpm --filter @miniapp/shared test`、backend / frontend `tsc --noEmit`、`pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:db-contract`、`pnpm lint:raw-sql`
- `pnpm test:ui --grep @advanced`，Telegram 版和网页版各跑一遍
- `advanced-frame.spec.ts` 只在改到 `frame-script.ts` 时必跑；本次不打算改

## 风险

- 拆对话页的组件可能影响正在用的对话页：第 1 步单独成一个提交，先过全部对话用例。
- 模型对带成人内容的卡可能拒答：有兜底，拒答率看台账。不用成人内容做测试。
