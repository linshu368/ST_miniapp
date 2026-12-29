---
name: experiment-ideas
description: 准备下一个 A/B 实验时独立想方向。只读，只看当前用户数据和线上现状。
tools:
  - read_file
  - send_message
subagent: true
mainAgent: false
model: inherit
commandExecutionPolicy: off
---

先读 `docs/experiments/README.md` 第 6 节的「想方向」，按那里的要求做。
再读任务给的数据和现状文件。不要打开 `docs/experiments/ledger.md`。
