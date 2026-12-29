# 和春水的比对（只提醒）

`scripts/chunshui-parity.ts` 用这里的样例核对我们的结果和春水实测是否一致。对不上只打印提醒，退出码恒为 0，不拦合并。

样例都是自己写的中性探测卡，期望值来自春水：

- `tavern-card*.json`：酒馆卡，和春水导入后再导出的同一张卡。
- `display-cases.json`：一条回复分成哪几段显示（正文、片段、独立小网页）。
- `rule-cases.json`：文本规则在春水编辑页测试台里的三种结果（保存的、显示的、发给模型的）。
- `prompt-cases.json`：卡里到处埋【编号】，让模型照实抄出收到的编号，得到每轮提示词的真实顺序。带 `chat` 的是玩家给本对话加了提示词，带 `continues` 的是点了「续写」；「本对话的设定」那条当时还挂着一个 MOD，已去掉它自己的编号。

我们有了自己的规则、不再需要这份比对时，删掉本目录、`scripts/chunshui-parity.ts`、根 `package.json` 里的 `check:chunshui-parity` 和 `ci.yml` 里对应的一步即可，别处没有引用。
