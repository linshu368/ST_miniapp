# 开发流程

Trellis 只用来留住大任务的设计和跨会话的进度。小改动直接做，不建任务。

流程、技能和代理说明都按本项目改短过，不要跑 `trellis update`，它会拿上游的长模板盖回来。

## 目录

- `.trellis/tasks/{MM-DD-名字}/`：任务目录。`prd.md` 写需求和验收标准，`design.md` 写设计（背景、为什么这样选、放弃了什么），`implement.md` 写执行顺序和验证方法，`research/` 放调研。后三个按需要写。这里是留痕，给以后追溯的人看，平时没人读，过程、数据、验收和上线记录想写多细都行。
- `.trellis/spec/`：各包踩过的坑和边界，按改动范围读对应的 `index.md`。
- `.trellis/workspace/`：个人会话记录，可选。

## 命令

```bash
python3 ./.trellis/scripts/task.py create "<标题>" --slug <slug>   # 建任务
python3 ./.trellis/scripts/task.py start <任务>                    # 开始实现
python3 ./.trellis/scripts/task.py current --source                # 当前任务
python3 ./.trellis/scripts/task.py finish                          # 清掉当前任务指针
python3 ./.trellis/scripts/task.py archive <任务> --no-commit      # 手动归档
python3 ./.trellis/scripts/task.py --help                          # 其余命令
python3 ./.trellis/scripts/get_context.py                          # 会话概况
python3 ./.trellis/scripts/get_context.py --mode packages          # 有哪些包和 spec
python3 ./.trellis/scripts/get_context.py --mode phase --step 2.2  # 某一步的说明
```

最后一次提交超过 14 天的任务每天自动归档（`.github/workflows/trellis-archive.yml`），也可以手动跑 `python3 ./.trellis/scripts/archive_stale.py --apply`，不带 `--apply` 只列出。归档目录在 `.ignore` 里，查历史用 `rg -u <关键词> .trellis/tasks/archive`。

## Phase Index

```text
Phase 1  规划：建任务、弄清需求、定方向
Phase 2  实现：写代码、验证
Phase 3  收尾：该改的文档改掉、提交、发布
```

- 1.0 建任务 · 1.1 弄清需求 · 1.2 调研（按需）· 1.4 开始实现
- 2.1 实现 · 2.2 检查
- 3.2 反复出现的 bug 做复盘（按需）· 3.3 文档 · 3.4 提交与发布

步骤是提示，不是关卡，按任务实际情况取舍。做到一半发现需求或设计不对，回去改文档再继续。

可用技能：方向没定用 `trellis-brainstorm`，动手前了解一个包的坑用 `trellis-before-dev`，写完检查用 `trellis-check`，同一个 bug 反复修用 `trellis-break-loop`，考虑要不要写文档用 `trellis-update-spec`。

## Phase 1: Plan

#### 1.0 建任务

跨会话、多人接手、或以后会有人问"当时为什么这样做"的任务才建。不确定就先不建，做到一半发现变大了再补。

#### 1.1 弄清需求

先查代码、配置和已有任务，能查到的不问用户。剩下真正由用户决定的问题一次问完，给出推荐答案和理由。

`prd.md` 写目标、验收标准和不做什么。方向没定的大任务，把方案和取舍讲给用户听，定下来再写代码；方向已经明确的，写完文档直接开始。

需要设计时写 `design.md`：背景、选了什么、为什么、放弃了什么。碰钱或数据迁移的再写兼容、发布顺序和回滚。

#### 1.2 调研

外部接口、供应商行为、陌生库先查官方文档或实测，结论放 `research/`，写明来源和日期。

#### 1.4 开始实现

`task.py start <任务>`。报会话身份错误时按提示设置 `TRELLIS_CONTEXT_ID`。

## Phase 2: Execute

#### 2.1 实现

读改动范围对应的 `.trellis/spec/<包>/<层>/index.md`，再读要改的代码和它的调用方。优先复用现有组件、hook、契约和模块。实现中发现设计不成立，改设计再继续，不硬凑。

#### 2.2 检查

对照 `prd.md` 的验收标准过一遍实际 diff，跑受影响包的 typecheck、测试和 lint。复杂任务还要在本地跑通完整链路和主要失败路径，做法见 `AGENTS.md` §6。

## Phase 3: Finish

#### 3.2 复盘

同一个 bug 修了两次以上，用 `trellis-break-loop` 找根因，看能不能用类型、约束、lint 或测试挡住它。

#### 3.3 文档

留痕和必读分开写：过程、验收、上线记录留在任务目录，详细点没关系。

再看有没有要给以后开工的人留一句的：这次有没有用户拍板的取舍、否掉的方案、查了很久的根因，或者外部平台的怪行为？有就按 `.trellis/spec/docs/process/index.md` 的模板记一条，没有就不写。这次改动让某句必读文档不成立，改掉或删掉。

#### 3.4 提交与发布

按 `AGENTS.md` §7。提交只含本次改动，工作区里别人的修改不要带进来。做完告诉用户结果、怎么验证的、还有什么没验证。
