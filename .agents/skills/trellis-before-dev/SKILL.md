---
name: trellis-before-dev
description: '动手写代码前，了解要改的包有哪些坑和边界。用于开始实现、或切换到另一个包的时候。'
---

# 动手前

1. 有任务目录就读 `prd.md`、`design.md`、`implement.md`（有哪个读哪个）。
2. 按改动范围读 `.trellis/spec/<包>/<层>/index.md`；不知道有哪些就跑 `python3 ./.trellis/scripts/get_context.py --mode packages`。跨端或跨层的改动再看 `.trellis/spec/guides/index.md`。
3. 读要改的代码、它的调用方和测试。文档和代码不一致时信代码，并把那句文档改掉。

读到够用就开始写，不用把所有文档读完。
