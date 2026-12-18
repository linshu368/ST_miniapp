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
10. [ ] 上线 3 天中期对比（P0/P1 两层表 + 每次成本，按 generation id 查 OpenRouter）。
