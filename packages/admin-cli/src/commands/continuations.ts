import { fetchAdminContinuation, setAdminContinuationStatus } from '@miniapp/admin-client';
import type { AdminContinuation } from '@miniapp/shared';
import { withReadRetry } from '../client';
import { requiredPositional, type CommandInput, type CommandSpec, type Ctx } from '../command';
import { CliError } from '../errors';

/** 续章：玩家举报后的处理。续章不审核，靠举报 + 这里下架。 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS_LABEL: Record<AdminContinuation['status'], string> = {
  public: '公开',
  withdrawn: '分享者已撤回',
  taken_down: '已下架',
};
const ID = {
  name: 'id',
  description: '续章 id（链接里 ct_ 后面那段也行）',
  required: true,
} as const;

function continuationId(input: CommandInput): string {
  const id = requiredPositional(input, 'id').replace(/^ct_/, '');
  if (!UUID_RE.test(id)) throw new CliError('usage', `续章 id 不是合法 UUID：${id}`);
  return id;
}

function describe(item: AdminContinuation): string {
  return [
    `${item.title}（${item.id}）`,
    `状态：${STATUS_LABEL[item.status]}`,
    `底卡：${item.base_character_name} · 第 ${item.story_turns} 轮`,
    `分享者：${item.sharer_name}`,
    `接手过：${item.fork_count} 人`,
  ].join('\n');
}

async function changeStatus(
  ctx: Ctx,
  input: CommandInput,
  to: AdminContinuation['status'],
  text: { action: string; effect: (current: AdminContinuation) => string }
) {
  const id = continuationId(input);
  const { client, config } = await ctx.auth();
  const current = await withReadRetry(() => fetchAdminContinuation(client, config.apiUrl, id));
  if (current.status === to)
    return { data: current, human: `已经是「${STATUS_LABEL[to]}」，没有改动` };
  if (to !== 'taken_down' && current.status !== 'taken_down')
    throw new CliError('validation_failed', '这张续章没有被下架，不用恢复');
  await ctx.confirm({
    action: `${text.action}「${current.title}」`,
    human: `${describe(current)}\n\n${STATUS_LABEL[current.status]} → ${STATUS_LABEL[to]}\n${text.effect(current)}`,
    preview: { id, title: current.title, from: current.status, to, fork_count: current.fork_count },
  });
  const data = await setAdminContinuationStatus(client, config.apiUrl, id, to);
  return { data, human: `「${data.title}」现在是「${STATUS_LABEL[data.status]}」` };
}

export const continuationCommands: CommandSpec[] = [
  {
    name: 'continuation get',
    summary: '续章：看一张续章的状态、底卡、分享者和接手人数',
    write: false,
    positionals: [ID],
    async run(ctx, input) {
      const id = continuationId(input);
      const { client, config } = await ctx.auth();
      const data = await withReadRetry(() => fetchAdminContinuation(client, config.apiUrl, id));
      return { data, human: describe(data) };
    },
  },
  {
    name: 'continuation takedown',
    summary: '续章：下架（不再出现，已接手的也不能再聊）',
    write: true,
    positionals: [ID],
    examples: ['pnpm admin continuation takedown <续章id> --yes'],
    run: (ctx, input) =>
      changeStatus(ctx, input, 'taken_down', {
        action: '下架续章',
        effect: (current) =>
          `已接手的 ${current.fork_count} 人也不能再聊。${
            current.status === 'withdrawn' ? '分享者自己撤回过，以后恢复要加 --withdrawn。' : ''
          }`,
      }),
  },
  {
    name: 'continuation restore',
    summary: '续章：恢复被下架的续章',
    write: true,
    positionals: [ID],
    options: {
      withdrawn: {
        type: 'boolean',
        description: '恢复成「分享者已撤回」：已接手的能继续聊，但不重新公开',
      },
    },
    examples: ['pnpm admin continuation restore <续章id> --yes'],
    run: (ctx, input) =>
      changeStatus(ctx, input, input.options.withdrawn ? 'withdrawn' : 'public', {
        action: '恢复续章',
        effect: () =>
          input.options.withdrawn
            ? '已接手的能继续聊，不重新公开。'
            : '重新公开，能被搜到和接手；分享者下架前自己撤回过的话，改用 --withdrawn。',
      }),
  },
];
