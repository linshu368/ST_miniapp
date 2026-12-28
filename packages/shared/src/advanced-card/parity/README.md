# 和春水的比对（只提醒）

`scripts/chunshui-parity.ts` 用这里的样例核对我们的结果和春水实测是否一致。对不上只打印提醒，退出码恒为 0，不拦合并。

样例都是自己写的中性探测卡，期望值来自春水的真实导出。

我们有了自己的规则、不再需要这份比对时，删掉本目录、`scripts/chunshui-parity.ts`、根 `package.json` 里的 `check:chunshui-parity` 和 `ci.yml` 里对应的一步即可，别处没有引用。
