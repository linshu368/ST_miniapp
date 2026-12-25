import {
  createFeedbackCampaign,
  deleteFeedbackCampaign,
  endFeedbackCampaign,
  formatFeedbackDeliveriesCsv,
  getFeedbackCampaign,
  listFeedbackCampaignDeliveries,
  listFeedbackCampaigns,
  previewFeedbackCampaign,
  publishFeedbackCampaign,
  updateFeedbackCampaign,
} from '@miniapp/admin-client';
import {
  AdminFeedbackCampaignInputSchema,
  AdminFeedbackCampaignPublishedUpdateSchema,
  FeedbackDeliveryStatusSchema,
  type AdminFeedbackDeliveryRow,
  type FeedbackDeliveryStatus,
} from '@miniapp/shared';
import { withReadRetry } from '../client';
import { intOption, requiredPositional, stringOption, type CommandSpec } from '../command';
import { CliError } from '../errors';
import { table } from '../output';

function parseStatusOption(raw: string | undefined): FeedbackDeliveryStatus | undefined {
  if (!raw) return undefined;
  const parsed = FeedbackDeliveryStatusSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CliError('usage', '--status 必须是 pending | shown | dismissed | submitted');
  }
  return parsed.data;
}

export const feedbackCommands: CommandSpec[] = [
  {
    name: 'feedback list',
    summary: '定向反馈问卷列表与回收统计',
    write: false,
    async run(ctx) {
      const { client, config } = await ctx.auth();
      const rows = await withReadRetry(() => listFeedbackCampaigns(client, config.apiUrl));
      return {
        data: rows,
        human: table(
          rows.map((r) => ({
            status: r.status,
            name: r.name,
            reward: r.reward_credits,
            surfaces: r.surfaces.join(','),
            funnel: `${r.stats.target_count}/${r.stats.shown_count + r.stats.submitted_count + r.stats.dismissed_count}/${r.stats.submitted_count}`,
            credits: r.stats.total_credits_granted,
            id: r.id,
          })),
          ['status', 'name', 'reward', 'surfaces', 'funnel', 'credits', 'id']
        ),
      };
    },
  },
  {
    name: 'feedback show',
    summary: '查看单条定向反馈问卷详情',
    write: false,
    positionals: [{ name: 'id', description: '问卷 UUID', required: true }],
    async run(ctx, input) {
      const id = requiredPositional(input, 'id');
      const { client, config } = await ctx.auth();
      const data = await withReadRetry(() => getFeedbackCampaign(client, config.apiUrl, id));
      return { data };
    },
  },
  {
    name: 'feedback save',
    summary: '从 JSON 文件创建或更新定向反馈问卷（草稿可全量更新，已发布仅更新 name/ends_at）',
    write: true,
    options: {
      id: { type: 'string', description: '已有问卷 UUID（不填则新建草稿）' },
      file: { type: 'string', description: '问卷 JSON 文件路径' },
    },
    examples: [
      'pnpm admin feedback save --file survey.json --yes',
      'pnpm admin feedback save --id <uuid> --file survey.json --yes',
    ],
    async run(ctx, input) {
      const file = stringOption(input, 'file');
      if (!file) throw new CliError('usage', '请通过 --file 指定问卷 JSON 文件');
      const id = stringOption(input, 'id');
      const raw = ctx.readJsonFile(file);
      const { client, config } = await ctx.auth();

      if (id) {
        const existing = await withReadRetry(() => getFeedbackCampaign(client, config.apiUrl, id));
        const schema =
          existing.status === 'draft'
            ? AdminFeedbackCampaignInputSchema
            : AdminFeedbackCampaignPublishedUpdateSchema;
        const parsed = schema.safeParse(raw);
        if (!parsed.success) {
          throw new CliError('validation_failed', '问卷 JSON 校验失败', {
            issues: parsed.error.issues,
          });
        }
        await ctx.confirm({
          action: `更新定向反馈问卷 ${existing.name}（${id}）`,
          human: `状态：${existing.status}\n源文件：${file}`,
          preview: { id, status: existing.status, payload: parsed.data },
        });
        const data = await updateFeedbackCampaign(client, config.apiUrl, id, parsed.data);
        return { data, human: `已更新问卷 ${data.name}（${data.id}）` };
      }

      const parsed = AdminFeedbackCampaignInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new CliError('validation_failed', '问卷 JSON 校验失败', {
          issues: parsed.error.issues,
        });
      }
      await ctx.confirm({
        action: `新建定向反馈问卷草稿 ${parsed.data.name}`,
        human: [
          `标题：${parsed.data.title}`,
          `投放端：${parsed.data.surfaces.join(', ')}`,
          `奖励：${parsed.data.reward_credits} 星尘`,
          `名单：TG ${parsed.data.target_tg_ids.length} / 邮箱 ${parsed.data.target_emails.length}`,
        ].join('\n'),
        preview: parsed.data,
      });
      const data = await createFeedbackCampaign(client, config.apiUrl, parsed.data);
      return { data, human: `已创建草稿 ${data.name}（${data.id}）` };
    },
  },
  {
    name: 'feedback delete',
    summary: '删除未发布的定向反馈问卷草稿',
    write: true,
    positionals: [{ name: 'id', description: '草稿问卷 UUID', required: true }],
    async run(ctx, input) {
      const id = requiredPositional(input, 'id');
      const { client, config } = await ctx.auth();
      const existing = await withReadRetry(() => getFeedbackCampaign(client, config.apiUrl, id));
      if (existing.status !== 'draft') {
        throw new CliError('conflict', '已发布或已结束的问卷不可删除');
      }
      await ctx.confirm({
        action: `删除草稿问卷 ${existing.name}（${id}）`,
        human: `将永久删除草稿：${existing.name}`,
        preview: { id, name: existing.name, status: existing.status },
      });
      await deleteFeedbackCampaign(client, config.apiUrl, id);
      return { data: { deleted: true, id }, human: `已删除草稿 ${existing.name}` };
    },
  },
  {
    name: 'feedback preview',
    summary: '发布前预览目标用户命中数、未匹配项、抽样与最大星尘成本',
    write: false,
    positionals: [{ name: 'id', description: '问卷 UUID', required: true }],
    async run(ctx, input) {
      const id = requiredPositional(input, 'id');
      const { client, config } = await ctx.auth();
      const data = await withReadRetry(() => previewFeedbackCampaign(client, config.apiUrl, id));
      return {
        data,
        human: [
          `命中唯一账号：${data.matched_count}`,
          `预计最大星尘成本：${data.max_cost_credits}`,
          `未匹配 TG ID：${data.unmatched_tg_ids.length}`,
          `未匹配邮箱：${data.unmatched_emails.length}`,
          `fingerprint：${data.fingerprint}`,
        ].join('\n'),
      };
    },
  },
  {
    name: 'feedback publish',
    summary: '预览确认并发布定向反馈问卷（冻结名单、内容与奖励并写入投递表）',
    write: true,
    positionals: [{ name: 'id', description: '草稿问卷 UUID', required: true }],
    async run(ctx, input) {
      const id = requiredPositional(input, 'id');
      const { client, config } = await ctx.auth();
      const campaign = await withReadRetry(() => getFeedbackCampaign(client, config.apiUrl, id));
      if (campaign.status !== 'draft') {
        throw new CliError('conflict', `问卷当前状态为 ${campaign.status}，无法重复发布`);
      }
      const preview = await withReadRetry(() => previewFeedbackCampaign(client, config.apiUrl, id));
      if (preview.matched_count === 0) {
        throw new CliError('validation_failed', '目标名单未匹配到任何有效账号，无法发布');
      }
      await ctx.confirm({
        action: `发布定向反馈问卷 ${campaign.name}（${id}）`,
        human: [
          `标题：${campaign.title}`,
          `投放端：${campaign.surfaces.join(', ')}`,
          `命中唯一账号：${preview.matched_count}（未匹配 TG ${preview.unmatched_tg_ids.length} / 邮箱 ${preview.unmatched_emails.length}）`,
          `单份奖励：${campaign.reward_credits} 星尘 · 预计最大成本：${preview.max_cost_credits} 星尘`,
          `fingerprint：${preview.fingerprint}`,
        ].join('\n'),
        preview: { surfaces: campaign.surfaces, ...preview },
      });
      const data = await publishFeedbackCampaign(client, config.apiUrl, id, preview.fingerprint);
      return {
        data,
        human: `已发布问卷 ${campaign.name}，锁定 ${data.matched_count} 个账号（published_at=${data.published_at}）`,
      };
    },
  },
  {
    name: 'feedback end',
    summary: '手动结束进行中的定向反馈问卷',
    write: true,
    positionals: [{ name: 'id', description: '进行中问卷 UUID', required: true }],
    async run(ctx, input) {
      const id = requiredPositional(input, 'id');
      const { client, config } = await ctx.auth();
      const campaign = await withReadRetry(() => getFeedbackCampaign(client, config.apiUrl, id));
      if (campaign.status !== 'published') {
        throw new CliError('conflict', `问卷当前状态为 ${campaign.status}，只有进行中可结束`);
      }
      await ctx.confirm({
        action: `结束定向反馈问卷 ${campaign.name}（${id}）`,
        human: `结束后未弹出的 ${campaign.stats.pending_count} 个账号将不再看到弹窗。`,
        preview: { id, name: campaign.name, stats: campaign.stats },
      });
      const data = await endFeedbackCampaign(client, config.apiUrl, id);
      return { data, human: `已结束问卷 ${campaign.name}（ended_at=${data.ended_at}）` };
    },
  },
  {
    name: 'feedback responses',
    summary: '导出或查看定向反馈问卷的投递与回复明细（支持 --format csv 全量翻页导出）',
    write: false,
    positionals: [{ name: 'id', description: '问卷 UUID', required: true }],
    options: {
      status: { type: 'string', description: '筛选状态：pending | shown | dismissed | submitted' },
      q: { type: 'string', description: '按 TG ID 或邮箱子串筛选' },
      format: { type: 'string', description: '输出格式：table（默认） | csv' },
      limit: { type: 'string', description: '单页条数（默认 50，最大 200；加 --all 拉取全部）' },
      all: { type: 'boolean', description: '自动翻页拉取全部结果' },
    },
    async run(ctx, input) {
      const id = requiredPositional(input, 'id');
      const status = parseStatusOption(stringOption(input, 'status'));
      const q = stringOption(input, 'q');
      const format = stringOption(input, 'format') ?? 'table';
      if (format !== 'table' && format !== 'csv') {
        throw new CliError('usage', '--format 必须是 table 或 csv');
      }
      const fetchAll = input.options.all === true || format === 'csv';
      const limit = intOption(input, 'limit', fetchAll ? 200 : 50, 200);
      const { client, config } = await ctx.auth();

      const items: AdminFeedbackDeliveryRow[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 100; page += 1) {
        const res = await withReadRetry(() =>
          listFeedbackCampaignDeliveries(client, config.apiUrl, id, {
            status,
            q,
            cursor,
            limit,
          })
        );
        items.push(...res.items);
        if (!fetchAll || !res.next_cursor) {
          cursor = res.next_cursor ?? undefined;
          break;
        }
        cursor = res.next_cursor;
      }

      if (format === 'csv') {
        return { data: items, human: formatFeedbackDeliveriesCsv(items) };
      }
      return {
        data: { items, next_cursor: cursor ?? null },
        human: table(
          items.map((row) => ({
            status: row.status,
            surface: row.shown_surface ?? '—',
            tg_id: row.tg_id ?? '—',
            email: row.email ?? '—',
            credits: row.credits,
            answer: (row.answer_text ?? '').slice(0, 60),
          })),
          ['status', 'surface', 'tg_id', 'email', 'credits', 'answer']
        ),
      };
    },
  },
];
