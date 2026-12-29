# 任务清单

- [ ] 通过 Trellis 门禁验证并 `task.py start`
- [ ] 更新 `packages/shared/src/api/growth-experiments.ts` 导出基准模型与 `2026-12-03` 实验常量
- [ ] 改造 `default-experiment.ts`、`selection.ts`、`resolve-model.ts` 实现全量默认畅聊 + `2026-12-03` 模型对比实验
- [ ] 更新并补全 `default-experiment.test.ts` 单测
- [ ] 运行全仓 typecheck、各项 lint 门禁与全量单元测试
- [ ] 提 PR 合入 `dev`，cherry-pick 提 Release PR 合入 `main`，验证 Railway 6/6 服务 `SUCCESS`
- [ ] 发布生产 `growth_experiments` v3 配置（关旧实验、开 `2026-12-03`、保 `exp_new_user_bonus`）并回读验证
- [ ] 升级 Grafana 看板 `st-growth-ab-experiments` 补齐模型对比指标与 2×2 矩阵
