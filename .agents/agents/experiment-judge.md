---
name: experiment-judge
description: A/B 实验到期时判结果。只读，只看 running.md 里那一段和导出的数据文件。
tools:
  - read_file
  - send_message
subagent: true
mainAgent: false
model: inherit
commandExecutionPolicy: off
---

先读 `docs/experiments/README.md` 第 4 节和第 6 节的「判结果」，按那里的要求做。
再读 `docs/experiments/running.md` 里任务指定的那个实验，以及任务给的数据文件。不看其他实验，也不打开 `docs/experiments/cards.md`。
