import {
  emptyAdvancedCardContent,
  plainRulePattern,
  type AdvancedTextRule,
  type AdvancedWorldBookEntry,
} from '@miniapp/shared';
import { importNotes, type ConvertedCard } from './notes.js';
import {
  hasContent,
  isObject,
  listOf,
  numberOf,
  objectOf,
  textOf,
  textsOf,
  uuidOf,
} from './read.js';
import type { Json } from './read.js';

/**
 * 酒馆角色卡（V1 平铺，V2 / V3 在 data 里）→ 春水格式，换算方式照春水实测。
 * 春水会丢的插入位置、深度、角色、概率、粘滞、副关键词逻辑我们同样不参与拼装，原文件留底。
 */
export function isTavern(raw: Json): boolean {
  const card = isObject(raw.data) ? raw.data : raw;
  return (
    textOf(raw.spec).startsWith('chara_card') ||
    (typeof card.name === 'string' &&
      ['first_mes', 'personality', 'scenario', 'mes_example'].some((key) => key in card))
  );
}

function tavernEntry(value: Json, index: number): AdvancedWorldBookEntry {
  return {
    name: textOf(value.name) || textOf(value.comment),
    content: textOf(value.content),
    enabled: value.enabled === true,
    constant: value.constant === true,
    keys: textsOf(value.keys),
    secondaryKeys: textsOf(value.secondary_keys),
    logic: 0,
    selective: value.selective === true,
    useRegex: value.use_regex === true,
    triggerExpression: '',
    triggerAreas: [1],
    scanDepth: 0,
    probability: 100,
    insertionOrder: numberOf(value.insertion_order, 0),
    insertionPositions: [1],
    displayIndex: index,
  };
}

/** `/正文/修饰符` 拆开；没有斜杠包裹的整段当正文，按全部替换算（春水实测）。 */
export function splitRegex(source: string): { pattern: string; flags: string } {
  const match = /^\/([\s\S]+)\/([a-z]*)$/.exec(source);
  return match ? { pattern: match[1]!, flags: match[2]! } : { pattern: source, flags: 'g' };
}

/**
 * 和春水一样分两种写法存（实测）：只改显示的留浏览器写法；会改到模型内容的转成默认写法，
 * 修饰符写到开头，没有 g 记成只替换第一处。带前后断言的春水会停用，我们跑得了，照常启用。
 */
function tavernRule(value: Json): AdvancedTextRule {
  const placement = listOf(value.placement);
  // 1 = 玩家输入，2 = AI 回复；斜杠命令、世界书等其他作用点春水没有，转成停用
  const target = [
    ...(placement.includes(2) ? (['ai'] as const) : []),
    ...(placement.includes(1) ? (['user'] as const) : []),
  ];
  const display = value.markdownOnly === true;
  const prompt = value.promptOnly === true;
  const layer = display === prompt ? 'display_and_prompt' : display ? 'display' : 'prompt';
  const { pattern, flags } = splitRegex(textOf(value.findRegex));
  const replacement = textOf(value.replaceString).replaceAll('{{match}}', () => '$&');
  return {
    id: uuidOf(value.id),
    name: textOf(value.scriptName),
    enabled: value.disabled !== true && target.length > 0,
    kind: 'replace',
    target: target.length ? target : ['ai'],
    layer,
    replacement,
    ...(layer === 'display'
      ? { pattern, flags, dialect: 'js', first_only: false }
      : plainRulePattern(pattern, flags)),
  };
}

/** 春水把这几段拼成一份「人设与规则」，标题和顺序照它的来。 */
function systemPrompt(card: Json): string {
  return [
    textOf(card.system_prompt),
    ...(
      [
        ['角色设定', card.description],
        ['性格特点', card.personality],
        ['情景设定', card.scenario],
        ['对话示例', card.mes_example],
      ] as const
    ).map(([title, text]) => (textOf(text) ? `## ${title}\n${textOf(text)}` : '')),
  ]
    .filter(Boolean)
    .join('\n\n');
}

function scriptCount(extensions: Json): number {
  const helper = objectOf(extensions.tavern_helper);
  return listOf(helper.scripts).length + listOf(extensions.TavernHelper_scripts).length;
}

export function convertTavern(raw: Json): ConvertedCard {
  const card = isObject(raw.data) ? raw.data : raw;
  const extensions = objectOf(card.extensions);
  const content = emptyAdvancedCardContent();
  const firstMessage = textOf(card.first_mes);
  content.info = {
    ...content.info,
    title: textOf(card.name),
    summary: textOf(card.name),
    tags: textsOf(card.tags),
  };
  content.prompt = {
    ...content.prompt,
    system_prompt: systemPrompt(card),
    post_prompt: textOf(card.post_history_instructions),
    world_book: listOf(objectOf(card.character_book).entries).filter(isObject).map(tavernEntry),
    text_rules: listOf(extensions.regex_scripts).filter(isObject).map(tavernRule),
  };
  content.display = {
    ...content.display,
    openings: firstMessage ? [{ user: firstMessage, ai: '' }] : [],
  };
  return {
    source: 'tavern',
    content,
    notes: importNotes({
      alternate_greetings: listOf(card.alternate_greetings).filter(hasContent).length,
      depth_prompt: hasContent(objectOf(extensions.depth_prompt).prompt) ? 1 : 0,
      scripts: scriptCount(extensions),
    }),
  };
}
