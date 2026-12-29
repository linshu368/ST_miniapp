# Trellis 任务每天自动归档（超过 14 天）

## Goal

活跃任务目录越堆越多，AI 每次开工都要看一堆过时的任务。归档脚本 `archive_stale.py` 早就有，但只能手动跑，11-06 之后没人再跑。改成每天自动跑。

用户 12-08 定的原则：**这是单独的一条线，完全只作用于归档，不跟日常合并混在一起、不用日常那套规则；不要太复杂；天数 14 天。**

## Requirements

- 新增单独的 GitHub 定时任务 `.github/workflows/trellis-archive.yml`：每天北京时间 04:00 跑，也可手动触发。
- 只做一件事：在最新 dev 上把最后一次提交超过 14 天的任务挪进 `.trellis/tasks/archive/年-月/`，标成已完成。暂停的、还有活跃子任务的不动（沿用脚本现有规则）。
- 不写回 spec：给 `archive_stale.py` 加 `--move-only`，跳过 `task.py archive` 的 module knowledge 写回，任务里的 module-updates 原样跟着进归档目录。手动跑的老用法不变。
- 自己的规则只有一条：提交前核对改动全部在 `.trellis/tasks/` 下，有一个不在就作废、不提交，Actions 标红。
- 直接提交到 dev，不开 PR，不跑日常 CI。dev 要求每个提交带「Quality Gate」通过标记，归档提交在上一条核对通过后由本任务自己打这个标记；日常代码的检查规则不动。
- 没有要归档的任务时空跑结束，不产生任何提交。
- AGENTS.md、README 的"手动跑"改成"每天自动归档"。

## Acceptance Criteria

- [ ] `archive_stale.py --move-only --apply` 只改 `.trellis/tasks/`，不碰 `.trellis/spec/`。
- [ ] 不带 `--move-only` 时行为与原来一致。
- [ ] 工作流进入 main 后可手动触发，没有到期任务时空跑成功、不产生提交。
- [ ] 第一次真正有任务到期（约 12-15，12-01 那批）时，归档提交直接进 dev，PR 列表里没有它。

## Android/iOS 性能 P95 门禁

不适用：只改 `.github` 工作流、`.trellis` 脚本与说明文档，不进入前后端运行代码。
