# Task Breakdown

- Done: `archive_stale.py` 加 `--move-only`（只挪目录、标 completed、写 notes，不走 `task.py archive`），老用法不变。
- Done: 新增 `.github/workflows/trellis-archive.yml`：每天 20:00 UTC（北京 04:00）+ 手动触发；检出 dev → 归档 → 核对改动全在 `.trellis/tasks/` → 提交 → 推临时分支 → 打「Quality Gate」通过标记 → 快进 dev → 删临时分支。
- Done: AGENTS.md 第 6 条、README 的归档说明改成每天自动。
- Done: 本地模拟（临时工作区）三种情况：有到期任务（`DAYS=6` 归档 3 个，提交说明正确、只动 `.trellis/tasks/`）、无到期任务（空跑、无输出）、混入 `.trellis/tasks/` 外的文件（作废、exit 1、不提交）。
- Todo: 进 dev、进 main（定时任务只从默认分支 main 启动）后手动触发一次，确认空跑成功。
- Todo: 约 12-15（12-01 那批满 14 天）看第一次真正归档：提交直接进 dev，临时分支已删，PR 列表里没有它。若 push 被 dev 保护拒绝（标记不被认可），再改方案。
