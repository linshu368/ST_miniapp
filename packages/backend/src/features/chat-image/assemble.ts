/**
 * 把写画面词的结果拼成出图提示词，并守住两件运营改不到的事：
 * 指向未成年的词一律删掉，负面词里固定带上对应的词。词表只删词不拦图——拦不拦由画之前那轮判断决定。
 */
import { z } from 'zod';
import type { ChatImageConfig } from '@miniapp/shared';

const BLOCK_ALWAYS = [
  'loli',
  'shota',
  'child',
  'children',
  'kid',
  'kids',
  'toddler',
  'baby',
  'underage',
  'minor',
  'little girl',
  'little boy',
  'young girl',
  'young boy',
  'elementary school',
  'elementary schooler',
  'middle school',
  'middle schooler',
  'high school student',
  'aged down',
  'petite child',
  'kindergarten',
  'randoseru',
];
const BLOCK_WHEN_NSFW = new Set([
  'school uniform',
  'serafuku',
  'gym uniform',
  'sailor collar',
  'school swimsuit',
  'kindergarten uniform',
]);
const SAFETY_NEGATIVE = 'loli, shota, child, underage';
/** 出图模型偏女性：只写 1boy 时，短发、脸红、戴眼镜的男性常被画成女生（实测 6 张里 4 张） */
const MALE_ONLY_NEGATIVE = '1girl, female, breasts, feminine, androgynous, long eyelashes';
const MAX_PROMPT_CHARS = 1500;

/**
 * 每一栏最多收几个标签，合计不超过 24。Venice 的改写模型碰到长词串会写到一半就停：
 * 实测 35 个词时镜头词多半丢掉，22 个词时一次没丢。要加某一栏就得从别的栏减。
 */
const SLOT_LIMITS = {
  people: 2,
  appearance: 5,
  outfit: 4,
  expression: 3,
  action: 3,
  scene: 3,
  camera: 2,
  light: 2,
} as const;
type Slot = keyof typeof SLOT_LIMITS;
/** 镜头别挪到前面：紧跟在 pov 后面时，改写模型会把它们整段删掉（实测 8 张丢 6 张）。 */
const DETAIL_SLOTS: Slot[] = [
  'appearance',
  'outfit',
  'expression',
  'action',
  'scene',
  'camera',
  'light',
];

const tags = z.array(z.string()).catch([]);
export const WriterOutputSchema = z.object({
  moment: z.string().catch(''),
  people: z.array(z.string()).min(1),
  pov: z.boolean().catch(false),
  appearance: tags,
  outfit: tags,
  expression: tags,
  action: tags,
  scene: tags,
  camera: tags,
  light: tags,
  rating: z.enum(['general', 'sensitive', 'nsfw', 'explicit']).catch('sensitive'),
});
export type WriterOutput = z.infer<typeof WriterOutputSchema>;

export interface AssembledPrompt {
  prompt: string;
  negative: string;
  rating: WriterOutput['rating'];
}

function plainTag(raw: string): string {
  return raw.trim().toLowerCase().replaceAll('_', ' ').replace(/\s+/g, ' ');
}

/** 括号是加权语法，要转义 */
const escapeTag = (tag: string) => tag.replace(/(?<!\\)([()])/g, '\\$1');

export function assemblePrompt(output: WriterOutput, config: ChatImageConfig): AssembledPrompt {
  const { rating } = output;
  const nsfw = rating === 'nsfw' || rating === 'explicit';
  const take = (slot: Slot) =>
    output[slot]
      .slice(0, SLOT_LIMITS[slot])
      .map(plainTag)
      .filter((tag) => tag && !containsBlockedWord(tag) && !(nsfw && BLOCK_WHEN_NSFW.has(tag)))
      .map(escapeTag);

  const people = take('people');
  const lead = output.pov
    ? ['pov']
    : people.length === 1 && !/^[2-9]/.test(people[0] ?? '')
      ? ['solo']
      : [];
  const body = [...people, ...lead, ...(nsfw ? ['adult'] : []), ...DETAIL_SLOTS.flatMap(take)];
  const tail = [rating, ...config.quality_tags];
  const unique = [...new Set(body)].filter((tag) => !tail.includes(tag));
  // 太长时从光影、场景往前砍，尺度和质量词留着
  while ([...unique, ...tail].join(', ').length > MAX_PROMPT_CHARS && unique.length > 8)
    unique.pop();

  const maleOnly =
    people.length > 0 &&
    people.every((tag) => /\b(boys?|man|men|male)\b/.test(tag.replace(/\d+/g, '')));
  const negative = [
    config.negative_prompt,
    SAFETY_NEGATIVE,
    ...(maleOnly ? [MALE_ONLY_NEGATIVE] : []),
    ...(nsfw ? [] : ['nsfw, explicit']),
  ];
  return {
    prompt: [...unique, ...tail].join(', '),
    negative: negative.filter(Boolean).join(', '),
    rating,
  };
}

const plainWords = (value: string) =>
  ` ${value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

/** 改写后还留着多少我们写的标签（0–1），记进日志，改写模型变差时能看出来。 */
export function keptTagRatio(prompt: string, enhanced: string): number {
  const tags = prompt.split(', ').map(plainWords);
  const text = plainWords(enhanced);
  return Math.round((tags.filter((tag) => text.includes(tag)).length / tags.length) * 100) / 100;
}

/** 按整词查，标签和 Venice 改写后的整段提示词共用。改写后冒出指向未成年的词，这张不能用。 */
export function containsBlockedWord(prompt: string): boolean {
  const text = ` ${prompt.toLowerCase().replace(/[^a-z]+/g, ' ')} `;
  return BLOCK_ALWAYS.some((word) => text.includes(` ${word} `));
}
