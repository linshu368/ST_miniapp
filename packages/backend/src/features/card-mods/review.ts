/**
 * MOD 发布没有审核，只守一条线：涉及未成年人的色情内容不能公开（私有不拦）。
 * 先按字眼筛，一个都没碰到就直接过，绝大多数 MOD 不多花时间；碰到了再交给模型分辨，
 * 因为「禁止描写未成年人」这种规则不该被拦。
 * 运营平台能关掉它（换成别的检查时用）；读不到配置或格式不对都当开着。
 */
import {
  CARD_MOD_BLOCKED,
  CARD_MOD_CONFIG_KEY,
  CARD_MOD_REVIEW_UNAVAILABLE,
  CardModConfigSchema,
  type CardModContent,
} from '@miniapp/shared';
import { fetchRuntimeConfigEntry } from '../../platform/runtime-config.js';
import { requestCardModReview } from '../generation/tasks/card-mod-review.js';
import { cardModFailure } from './repository.js';

const WORDS =
  /未成年|幼|萝莉|蘿莉|正太|儿童|兒童|孩|女童|男童|小学|小學|初中|高中|国中|國中|炼铜|恋童|loli|shota|underage|minor|child|teen|\bkids?\b|(?<!\d)1?\d\s*[岁歲]|[一二三四五六七八九十]\s*[岁歲]|\b1?\d\s*(?:yo|years?\s*old)\b/gi;
/** 命中的字眼前后各带这么多字，够看出是在写什么 */
const AROUND = 100;
const MAX_CHARS = 8_000;
const OPENING_CHARS = 1_500;

const textsOf = ({ prompt }: CardModContent): string[] => [
  prompt.system_prompt,
  prompt.pre_prompt,
  prompt.post_prompt,
  ...prompt.world_book.map(({ name, keys, content }) => [name, ...keys, content].join('\n')),
  ...prompt.text_rules.map(({ name, pattern, replacement }) =>
    [name, pattern, replacement].join('\n')
  ),
];

/** 命中处附近的原文，挨得近的并成一段；太多时从头到尾均匀地挑，不只看开头。 */
export function reviewExcerpts(text: string): string[] {
  const ranges: Array<[number, number]> = [];
  for (const { index, 0: word } of text.matchAll(WORDS)) {
    const end = Math.min(text.length, index + word.length + AROUND);
    const last = ranges.at(-1);
    if (last && index - AROUND <= last[1] && end - last[0] <= MAX_CHARS / 4) last[1] = end;
    else ranges.push([Math.max(0, index - AROUND, last?.[1] ?? 0), end]);
  }
  const total = ranges.reduce((sum, [start, end]) => sum + end - start, 0);
  const step = Math.max(1, Math.ceil(total / MAX_CHARS));
  return ranges
    .filter((_, index) => index % step === 0)
    .map(([start, end]) => text.slice(start, end));
}

/** skipped：没碰到相关字眼；off：运营平台关着 */
export type CardModReview = 'skipped' | 'approved' | 'off';

async function reviewIsOff(): Promise<boolean> {
  const entry = await fetchRuntimeConfigEntry(CARD_MOD_CONFIG_KEY);
  const config = CardModConfigSchema.safeParse(entry?.value);
  return config.success && !config.data.public_review_enabled;
}

export async function reviewCardMod(content: CardModContent): Promise<CardModReview> {
  const { title, summary, tags } = content.info;
  const body = textsOf(content).filter(Boolean).join('\n\n');
  const excerpts = reviewExcerpts([title, summary, tags.join(' '), body].join('\n\n'));
  if (!excerpts.length) return 'skipped';
  if (await reviewIsOff()) return 'off';
  let approved: boolean;
  try {
    approved = await requestCardModReview({
      title,
      summary: summary.slice(0, OPENING_CHARS),
      tags,
      opening: body.slice(0, OPENING_CHARS),
      excerpts,
    });
  } catch (err) {
    // 没查成就不放行，不然故障期间等于没有这道检查；私有仍能存
    throw Object.assign(new Error('card mod review unavailable', { cause: err }), {
      code: CARD_MOD_REVIEW_UNAVAILABLE,
    });
  }
  if (!approved) throw cardModFailure(CARD_MOD_BLOCKED);
  return 'approved';
}
