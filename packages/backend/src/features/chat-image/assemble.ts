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
 * 每一栏最多收几个标签，合计 35 个（实测排在最末的词也画得出来），再多画面会乱。
 */
const SLOT_LIMITS = {
  people: 2,
  appearance: 8,
  outfit: 6,
  expression: 4,
  action: 4,
  scene: 5,
  camera: 3,
  light: 3,
} as const;
type Slot = keyof typeof SLOT_LIMITS;
/** 改画面：玩家那句话展开成的词排最前，其他栏让出名额，总数不变，不然会被剧情里的词淹掉 */
const REDRAW_LIMITS: Record<Slot, number> = {
  people: 2,
  appearance: 7,
  outfit: 4,
  expression: 3,
  action: 3,
  scene: 3,
  camera: 2,
  light: 2,
};
const REQUEST_LIMIT = 10;
/** 镜头决定构图，放最前 */
const DETAIL_SLOTS: Slot[] = [
  'camera',
  'appearance',
  'outfit',
  'expression',
  'action',
  'scene',
  'light',
];

const tags = z.array(z.string()).catch([]);
export const WriterOutputSchema = z.object({
  moment: z.string().catch(''),
  request: tags,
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

const LOWER_BODY =
  /\b(pants|jeans|trousers|overalls|shorts|skirt|shoes|boots|heels|socks|stockings|pantyhose|thighhighs)\b/;
const FACE_ACTION = /\b(head|face|cheek|chin|lips|mouth|looking|breath|steam|tears|hair)\b/;

/**
 * 特写只留脸和上半身的词：词里还有站姿、裤子、柜台时，模型要把它们都画进来，镜头就被拉远了
 * （实测 6 张里只有 3 张够近）。写词提示词里也这么要求，但它不是每次都听。
 */
function tightenCloseUp(output: WriterOutput): WriterOutput {
  const isCloseUp = (tag: string) => /^close[- ]?up$/.test(plainTag(tag));
  if (!output.camera.some(isCloseUp) && !output.request.some(isCloseUp)) return output;
  const notWider = (tag: string) => !/^(upper body|cowboy shot|full body)$/.test(plainTag(tag));
  return {
    ...output,
    request: output.request.filter(notWider),
    outfit: output.outfit.filter((tag) => !LOWER_BODY.test(plainTag(tag))).slice(0, 2),
    action: output.action.filter((tag) => FACE_ACTION.test(plainTag(tag))),
    scene: output.scene.slice(0, 1),
    camera: ['close-up', ...output.camera.filter((tag) => !isCloseUp(tag) && notWider(tag))],
  };
}

/** 括号是加权语法，要转义 */
const escapeTag = (tag: string) => tag.replace(/(?<!\\)([()])/g, '\\$1');

export function assemblePrompt(written: WriterOutput, config: ChatImageConfig): AssembledPrompt {
  const output = tightenCloseUp(written);
  const { rating } = output;
  const nsfw = rating === 'nsfw' || rating === 'explicit';
  const limits = output.request.length > 0 ? REDRAW_LIMITS : SLOT_LIMITS;
  const clean = (list: string[], limit: number) =>
    list
      .slice(0, limit)
      .map(plainTag)
      .filter((tag) => tag && !containsBlockedWord(tag) && !(nsfw && BLOCK_WHEN_NSFW.has(tag)))
      .map(escapeTag);
  const take = (slot: Slot) => clean(output[slot], limits[slot]);

  const people = take('people');
  const lead = output.pov
    ? ['pov']
    : people.length === 1 && !/^[2-9]/.test(people[0] ?? '')
      ? ['solo']
      : [];
  const body = [
    ...people,
    ...lead,
    ...(nsfw ? ['adult'] : []),
    ...clean(output.request, REQUEST_LIMIT),
    ...DETAIL_SLOTS.flatMap(take),
  ];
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

/** 按整词查，childhood friend 这类词不受影响。 */
function containsBlockedWord(prompt: string): boolean {
  const text = ` ${prompt.toLowerCase().replace(/[^a-z]+/g, ' ')} `;
  return BLOCK_ALWAYS.some((word) => text.includes(` ${word} `));
}
