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
/** 改画面：一次最多加这么多；改很多次也不超过总数，从最不要紧的往前丢 */
const EDIT_LIMITS = { request: 10, total: 38 } as const;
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
export const RatingSchema = z.enum(['general', 'sensitive', 'nsfw', 'explicit']);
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
  rating: RatingSchema.catch('sensitive'),
});
export type WriterOutput = z.infer<typeof WriterOutputSchema>;

/** 改画面只交「加什么、拿掉什么」，合并由代码做：没提到的词逐字保留，不靠模型自觉 */
export const EditOutputSchema = z
  .object({
    intent: z.string().catch(''),
    request: tags,
    remove: tags,
    rating: RatingSchema.nullable().catch(null),
  })
  .refine((edit) => edit.request.length + edit.remove.length > 0);
export type EditOutput = z.infer<typeof EditOutputSchema>;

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
const SHOT_SIZE = /^(close[- ]?up|portrait|upper body|cowboy shot|full body|wide shot)$/;
const isCloseUp = (tag: string) => /^close[- ]?up$/.test(plainTag(tag));
/** 换成特写时照不到、留着又会把镜头拉远的姿势和手里的东西 */
const BODY_POSE =
  /\b(standing|sitting|walking|kneeling|lying|leaning|holding|carrying|hands?|arms?)\b/;
const UPPER_WEAR =
  /\b(shirt|blouse|sweater|cardigan|turtleneck|hoodie|jacket|coat|blazer|suit|vest|dress|kimono|robe|uniform|sleeves|collar)\b/;
const FACE_ACTION = /\b(head|face|cheek|chin|lips|mouth|looking|breath|steam|tears|hair)\b/;

/**
 * 特写只留脸和上半身的词：词里还有站姿、裤子、柜台时，模型要把它们都画进来，镜头就被拉远了
 * （实测 6 张里只有 3 张够近）。写词提示词里也这么要求，但它不是每次都听。
 */
function tightenCloseUp(output: WriterOutput): WriterOutput {
  if (!output.camera.some(isCloseUp)) return output;
  return {
    ...output,
    outfit: output.outfit.filter((tag) => !LOWER_BODY.test(plainTag(tag))).slice(0, 2),
    action: output.action.filter((tag) => FACE_ACTION.test(plainTag(tag))),
    scene: output.scene.slice(0, 1),
    camera: ['close-up', ...output.camera.filter((tag) => !SHOT_SIZE.test(plainTag(tag)))],
  };
}

/** 括号是加权语法，要转义 */
const escapeTag = (tag: string) => tag.replace(/(?<!\\)([()])/g, '\\$1');

export function assemblePrompt(written: WriterOutput, config: ChatImageConfig): AssembledPrompt {
  const output = tightenCloseUp(written);
  const take = (slot: Slot) => output[slot].slice(0, SLOT_LIMITS[slot]);
  return finish(
    {
      people: take('people'),
      pov: output.pov,
      details: DETAIL_SLOTS.flatMap(take),
      rating: output.rating,
    },
    config
  );
}

const PEOPLE = /^(\d+\+?|multiple )(girl|boy|other)s?$/;
/** 长相：改很多次以后也要排在旧的改动前面，不然会被挤到总数以外，人就不像了 */
const LOOK =
  /\b(hair|eyes|skin|breasts|ears|horns|tail|wings|freckles|glasses|beard|ponytail|twintails|braid|bangs|tall|mature|adult|slender|slim|muscular)\b/;

/** 上一张图的提示词拆回画面词；质量词、尺度和 solo 不算，拼的时候会重新加 */
export function promptTags(prompt: string, rating: string): string[] {
  const all = prompt.split(', ');
  const end = all.lastIndexOf(rating);
  return (end < 0 ? all : all.slice(0, end))
    .map((tag) => plainTag(tag.replace(/\\([()])/g, '$1')))
    .filter((tag) => tag && tag !== 'solo');
}

/** 在上一张的画面词上改：这次要的排最前，其余照旧。edit 为空就是同样的内容再画一张。 */
export function assembleEdit(
  previous: { tags: string[]; rating: WriterOutput['rating'] },
  edit: EditOutput | null,
  config: ChatImageConfig
): AssembledPrompt {
  const asked = (edit?.request ?? []).slice(0, EDIT_LIMITS.request).map(plainTag);
  // 景别只能有一个，写了两个等于没改
  const shot = asked.find((tag) => SHOT_SIZE.test(tag));
  const request = asked.filter((tag) => tag === shot || !SHOT_SIZE.test(tag));
  const closeUp = shot !== undefined && isCloseUp(shot);
  const rating = edit?.rating ?? previous.rating;
  // 换特写时偶尔会把上衣当成「照不到的」一起拿掉（实测 6 次里 1 次）；尺度没变就说明不是玩家要的
  const keepsWear = closeUp && rating === previous.rating;
  const removed = new Set(
    edit?.remove.map(plainTag).filter((tag) => !(keepsWear && UPPER_WEAR.test(tag)))
  );
  const kept = previous.tags.filter(
    (tag) =>
      !removed.has(tag) &&
      !(shot && SHOT_SIZE.test(tag)) &&
      !(closeUp && (LOWER_BODY.test(tag) || BODY_POSE.test(tag)))
  );
  const all = [
    ...request,
    ...kept.filter((tag) => LOOK.test(tag)),
    ...kept.filter((tag) => !LOOK.test(tag)),
  ];
  return finish(
    {
      people: all.filter((tag) => PEOPLE.test(tag)),
      pov: all.includes('pov'),
      details: all.filter((tag) => !PEOPLE.test(tag)).slice(0, EDIT_LIMITS.total),
      rating,
    },
    config
  );
}

function finish(
  picture: { people: string[]; pov: boolean; details: string[]; rating: WriterOutput['rating'] },
  config: ChatImageConfig
): AssembledPrompt {
  const { rating } = picture;
  const nsfw = rating === 'nsfw' || rating === 'explicit';
  const clean = (list: string[]) =>
    list
      .map(plainTag)
      .filter((tag) => tag && !containsBlockedWord(tag) && !(nsfw && BLOCK_WHEN_NSFW.has(tag)))
      .map(escapeTag);

  const people = clean(picture.people);
  const lead = picture.pov
    ? ['pov']
    : people.length === 1 && !/^([2-9]|multiple)/.test(people[0] ?? '')
      ? ['solo']
      : [];
  const body = [...people, ...lead, ...(nsfw ? ['adult'] : []), ...clean(picture.details)];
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
