import {
  eliminateCharacters,
  listCharacterEliminationCandidates,
  type EliminatedCharacterItem,
} from '@miniapp/admin-client';
import { withReadRetry } from '../client';
import { intOption, listPositional, type CommandInput, type CommandSpec } from '../command';
import { CliError } from '../errors';
import { table } from '../output';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OUTCOME_LABEL: Record<EliminatedCharacterItem['outcome'], string> = {
  privatized_and_notified: 'UGC → 已转私密并发送站内通知',
  privatized_no_owner: 'UGC → 已转私密（无有效作者账号）',
  already_private: 'UGC → 原本已是私密（跳过重复通知）',
  deleted: '官方卡 → 已直接归档删除',
};

function parseIds(input: CommandInput): string[] {
  const ids = [...new Set(listPositional(input, 'ids'))];
  const bad = ids.filter((id) => !UUID_RE.test(id));
  if (bad.length > 0) {
    throw new CliError('usage', `角色 id 不是合法 UUID：${bad.join(', ')}`);
  }
  return ids;
}

const CHANNEL_LABEL: Record<string, string> = {
  fast: '快通道(极差直判)',
  slow: '慢通道(宽窗达标)',
  watch: '观察中(放宽窗口)',
};

export const characterEliminationCommands: CommandSpec[] = [
  {
    name: 'character elimination-candidates',
    summary: '列出角色卡周度质量淘汰候选（快慢双通道：极差快筛 vs 一般低质宽窗观察）',
    write: false,
    options: {
      limit: { type: 'string', description: '返回上限（1–100，默认 15）' },
    },
    async run(ctx, input) {
      const limit = intOption(input, 'limit', 15, 100);
      const { client } = await ctx.auth();
      const rows = await withReadRetry(() => listCharacterEliminationCandidates(client, limit));
      const formatted = rows.map((r) => ({
        id: r.character_id,
        name: r.character_name,
        channel:
          (r.elimination_channel ? CHANNEL_LABEL[r.elimination_channel] : undefined) ??
          (r.is_elimination_candidate ? '达标' : '观察中'),
        source: r.is_ugc ? 'UGC(转私密+通知)' : '官方(直接删)',
        content:
          r.content_score !== undefined
            ? Number(r.content_score).toFixed(1)
            : Number(r.depth_score).toFixed(1),
        depth: Number(r.depth_score).toFixed(1),
        score: Number(r.score).toFixed(2),
        prob_lt45: `${(Number(r.below_median_prob) * 100).toFixed(1)}%`,
        n_c_eff: `${r.n_c} (${Number(r.n_eff).toFixed(1)})`,
      }));
      return {
        data: rows,
        human: table(formatted, [
          'channel',
          'source',
          'content',
          'depth',
          'score',
          'prob_lt45',
          'n_c_eff',
          'id',
          'name',
        ]),
      };
    },
  },
  {
    name: 'character eliminate',
    summary: '淘汰指定角色卡（UGC 卡自动转私密并通知作者，官方卡直接归档删除）',
    write: true,
    positionals: [
      { name: 'ids', required: true, variadic: true, description: '一个或多个角色 UUID' },
    ],
    async run(ctx, input) {
      const ids = parseIds(input);
      const { client } = await ctx.auth();
      await ctx.confirm({
        action: `淘汰 ${ids.length} 张角色卡`,
        human: `将按来源分流淘汰 ${ids.length} 张角色卡（UGC 卡转私密并站内通知创作者，官方卡直接归档删除）：\n  ${ids.join('\n  ')}`,
        preview: { character_ids: ids },
      });
      const result = await eliminateCharacters(client, ids);
      const lines = [
        `淘汰执行完成（当前布局版本 ${result.layout_version}）：`,
        ...result.items.map(
          (item) => `  ${item.name} (${item.id.slice(0, 8)})：${OUTCOME_LABEL[item.outcome]}`
        ),
      ];
      return {
        data: result,
        human: lines.join('\n'),
      };
    },
  },
];
