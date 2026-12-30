import { randomInt } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { importPurchasedCard } from '@miniapp/admin-client';
import { PURCHASE_BATCH_PATTERN } from '@miniapp/shared';
import { requiredPositional, stringOption, type CommandSpec, type Ctx } from '../command';
import { CliError } from '../errors';
import { note, table } from '../output';
import { importBatch, todayBatch } from '../world-card-batch';

/** 大世界卡：批量导入买来的卡 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGES = ['.png', '.jpg', '.jpeg', '.webp'];

function filesIn(ctx: Ctx, folder: string, extensions: string[]): string[] {
  const root = ctx.resolvePath(folder);
  try {
    return readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((name) => extensions.includes(extname(name).toLowerCase()))
      .sort()
      .map((name) => join(root, name));
  } catch {
    throw new CliError('usage', `无法读取文件夹：${folder}`);
  }
}

function shuffled<T>(items: T[]): T[] {
  const next = [...items];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [next[i], next[j]] = [next[j]!, next[i]!];
  }
  return next;
}

export const worldCardCommands: CommandSpec[] = [
  {
    name: 'world-card import',
    summary: '大世界卡：批量导入买来的卡，打上批次日期，封面从图片文件夹里随机取、不重复',
    write: true,
    positionals: [{ name: 'folder', description: '导出文件（.json）所在文件夹', required: true }],
    options: {
      covers: { type: 'string', description: '封面图片文件夹（png / jpg / webp）' },
      owner: { type: 'string', description: '挂在哪个用户名下（用户 id）' },
      batch: {
        type: 'string',
        description: '批次，默认今天的日期；同一天有第二批写成 2026-12-30-2',
      },
      public: {
        type: 'boolean',
        description: '导入后直接公开；不带则留作草稿，以后带上重跑即公开',
      },
    },
    examples: [
      'pnpm admin world-card import ./卡 --covers ./图 --owner <用户id>',
      'pnpm admin world-card import ./卡 --covers ./图 --owner <用户id> --public --yes',
    ],
    async run(ctx, input) {
      const covers = stringOption(input, 'covers');
      const owner = stringOption(input, 'owner');
      const batch = stringOption(input, 'batch') ?? todayBatch();
      if (!covers || !owner) throw new CliError('usage', '需要 --covers 和 --owner');
      if (!UUID_RE.test(owner)) throw new CliError('usage', `用户 id 不是合法 UUID：${owner}`);
      if (!PURCHASE_BATCH_PATTERN.test(batch))
        throw new CliError('usage', `批次要写成日期，如 2026-12-30：${batch}`);
      const files = filesIn(ctx, requiredPositional(input, 'folder'), ['.json']);
      const images = shuffled(filesIn(ctx, covers, IMAGES));
      const publish = input.options.public === true;
      if (!files.length) throw new CliError('usage', '文件夹里没有 .json 文件');
      if (images.length < files.length)
        throw new CliError('usage', `图片不够：${files.length} 张卡，只有 ${images.length} 张图`);
      const preview = { cards: files.length, images: images.length, batch, owner, publish };
      await ctx.confirm({
        action: `导入 ${files.length} 张大世界卡（批次 ${batch}，${publish ? '直接公开' : '先留作草稿'}）`,
        human: `挂在用户 ${owner} 名下；可选封面 ${images.length} 张`,
        preview,
      });
      const { client, config } = await ctx.auth();
      const { results, stopped } = await importBatch(
        files,
        images,
        (file, image) =>
          importPurchasedCard(client, config.apiUrl, {
            owner_user_id: owner,
            batch,
            raw: ctx.readJsonFile(file) as Record<string, unknown>,
            cover_base64: ctx.readBytes(image).toString('base64'),
            publish,
          }),
        ({ data, error }) =>
          note(error ? `失败：${error}` : `${data!.created ? '已导入' : '以前导过'} ${data!.id}`)
      );
      const rows = results.map(({ file, data, error }) => ({
        file: file.slice(ctx.resolvePath(requiredPositional(input, 'folder')).length + 1),
        id: data?.id ?? '',
        result: error ?? (data!.created ? '新导入' : '以前导过'),
        public: data?.public ? '公开' : '',
        missing: data?.missing.join('、') ?? '',
      }));
      const done = results.filter((row) => row.data).length;
      const summary = `批次 ${batch}：${done}/${files.length} 张${stopped ? `；中途停下：${stopped}。重跑同一条命令会接着导` : ''}`;
      return {
        data: { ...preview, done, stopped, results: rows },
        human: `${table(rows, ['result', 'public', 'missing', 'id', 'file'])}\n${summary}`,
      };
    },
  },
];
