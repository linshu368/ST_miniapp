# 任务

- [x] shared：`api/age-gate.ts`（版本号、状态/确认契约）并导出
- [x] backend：`routes/age-gate.ts`（GET/POST），在 settings 注册；`USER_MARK_KEYS` 加 key
- [x] frontend：`lib/api/age-gate.ts`；`components/legal/{age-gate,legal-document,legal-text,legal-links}`；`app/legal/{terms,privacy}`
- [x] 挂载：`app/providers.tsx`（Telegram）与 `web/main.tsx`（Web，协议页不套底栏）；Web 页面标题
- [x] 「我的」与游客版「我的」底部入口
- [ ] 验证：shared/backend/frontend typecheck、lint、复杂度、日志守卫、Web 构建、Next 构建；本地预览看 A 卡、协议页、我的入口、未满 18 岁
- [ ] 发布：dev PR → main PR → 部署核对（两个 Vercel 项目 + Railway 日志）→ 同步回 dev
