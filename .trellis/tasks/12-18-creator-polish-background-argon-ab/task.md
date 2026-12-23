# Task Breakdown

1. [x] generation-body.ts：导出「关思考」参数函数，gemini-4 走 minimal，润色复用。
2. [x] creator-polish-prompts.ts / creator-polish.ts：背景按 1:1 选首发（POLISH_MODELS 不动），结果带本次模型与桶。
3. [x] creator-polish-race.ts：每一路记 generation id，拍平进日志。
4. [x] creator-tools.ts：计数传实际模型；日志加 bucket；背景润色写响应头 X-Creator-Polish-Bucket。
5. [x] shared：桶取值与响应头名；cors exposedHeaders 加头。
6. [x] 前端：读响应头，润色测量带 polish_bucket；grafana-schema 登记。
7. [x] 看板 st-creator-polish 背景组按 model 拆开（线上 v7 已发布，回滚 v6；仓库 JSON 同步）。
8. [x] 验证：typecheck、相关测试、lint:backend-logging、lint:complexity。
9. [ ] 上线后：Railway 日志看 bucket 约 1:1、argon 首发没有 400；前端测量出现 polish_bucket。
10. [x] 上线 3 天中期对比：近 48h 首发成功率 argon 55.6% / grok 87.3%，每千次成本 $49 / $13（12-21），用户定结束 argon。

## 12-21：argon 换成 hydrogen（PRD「变更」一节）

11. [x] creator-polish-prompts.ts / shared：桶模型与桶名换成 hydrogen。
12. [x] creator-polish-race.ts / creator-polish.ts：hydrogen 思考先到就不起兜底、正文最迟 23 秒；带运营路由配置。
13. [x] 测试、看板 README 与 JSON 说明、registry 说明。
14. [ ] 上线后：日志看 bucket 约 1:1、hydrogen 首发没有 400、路由落在 AI Studio；同步线上看板说明文字。
15. [x] 上线后核对：两桶各有记录、首发写完、没有 400（12-21 21:35）。中期对比：用户 12-23 看过两天数据，首发成功率持平，不再单独做。

## 12-23：grok 换成 helium（PRD「变更（2026-12-23）」一节）

16. [x] creator-polish-prompts.ts / shared：背景两桶改成 hydrogen / helium，加停实验开关；桶枚举加 helium、保留 grok。
17. [x] 测试（分桶、helium 调用参数）、看板 README、registry 说明。
18. [ ] 上线后：日志看 bucket 约 1:1、helium 首发没有 400、成本能补上；同步线上看板说明文字。
19. [ ] 上线 3 天中期对比（P0/P1 两层表 + 每次成本）。
