import {
  eliminateCharacters,
  listCharacterEliminationCandidates,
  type EliminatedCharacterItem,
  type EliminationNotificationsMap,
} from '@miniapp/admin-client';
import { withReadRetry } from '../client';
import {
  intOption,
  listPositional,
  stringOption,
  type CommandInput,
  type CommandSpec,
  type Ctx,
} from '../command';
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

function parseNotificationsFile(
  ctx: Ctx,
  filePath: string | undefined,
  allowedIds: ReadonlySet<string>
): EliminationNotificationsMap | undefined {
  if (!filePath) return undefined;
  const raw = ctx.readJsonFile(filePath);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new CliError(
      'validation_failed',
      '--notifications-file 必须是按角色 UUID 映射 { title?, body } 的 JSON 对象'
    );
  }
  const map: EliminationNotificationsMap = {};
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!UUID_RE.test(id) || !allowedIds.has(id)) {
      throw new CliError('validation_failed', `通知映射中的角色 id 不在本次淘汰列表中：${id}`);
    }
    if (typeof entry === 'string') {
      const body = entry.trim();
      if (body.length < 1 || body.length > 4000) {
        throw new CliError('validation_failed', `角色 ${id} 的通知正文长度必须在 1–4000 字之间`);
      }
      map[id] = { body };
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new CliError(
        'validation_failed',
        `角色 ${id} 的通知配置必须是字符串或 { title?, body }`
      );
    }
    const obj = entry as Record<string, unknown>;
    const extraKeys = Object.keys(obj).filter((k) => k !== 'title' && k !== 'body');
    if (extraKeys.length > 0) {
      throw new CliError(
        'validation_failed',
        `角色 ${id} 的通知配置含未知字段：${extraKeys.join(', ')}`
      );
    }
    if (typeof obj.body !== 'string') {
      throw new CliError('validation_failed', `角色 ${id} 的通知配置缺少字符串 body`);
    }
    const body = obj.body.trim();
    if (body.length < 1 || body.length > 4000) {
      throw new CliError('validation_failed', `角色 ${id} 的通知正文长度必须在 1–4000 字之间`);
    }
    if (obj.title !== undefined && obj.title !== null && typeof obj.title !== 'string') {
      throw new CliError('validation_failed', `角色 ${id} 的通知 title 必须是字符串`);
    }
    const title = typeof obj.title === 'string' ? obj.title.trim() : undefined;
    if (title !== undefined && (title.length < 1 || title.length > 120)) {
      throw new CliError('validation_failed', `角色 ${id} 的通知标题长度必须在 1–120 字之间`);
    }
    map[id] = title ? { title, body } : { body };
  }
  return Object.keys(map).length > 0 ? map : undefined;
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
    options: {
      'notifications-file': {
        type: 'string',
        description:
          '按角色 UUID 映射定制站内个人通知的 JSON 文件（{ "<uuid>": { "title"?: "...", "body": "..." } }）',
      },
    },
    async run(ctx, input) {
      const ids = parseIds(input);
      const notifications = parseNotificationsFile(
        ctx,
        stringOption(input, 'notifications-file'),
        new Set(ids)
      );
      const customCount = notifications ? Object.keys(notifications).length : 0;
      const { client } = await ctx.auth();
      await ctx.confirm({
        action: `淘汰 ${ids.length} 张角色卡`,
        human: `将按来源分流淘汰 ${ids.length} 张角色卡（UGC 卡转私密并站内通知创作者${customCount > 0 ? `，其中 ${customCount} 张使用定制个人通知文案` : ''}；官方卡直接归档删除）：\n  ${ids.join('\n  ')}`,
        preview: {
          character_ids: ids,
          ...(notifications ? { custom_notifications: notifications } : {}),
        },
      });
      const result = await eliminateCharacters(client, ids, notifications);
      const lines = [
        `淘汰执行完成（当前布局版本 ${result.layout_version}）：`,
        ...result.items.map(
          (item) =>
            `  ${item.name} (${item.id.slice(0, 8)})：${OUTCOME_LABEL[item.outcome]}${item.custom_notification ? '（定制通知）' : ''}`
        ),
      ];
      return {
        data: result,
        human: lines.join('\n'),
      };
    },
  },
];
