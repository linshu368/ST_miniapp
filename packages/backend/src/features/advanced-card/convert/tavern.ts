import {
  emptyAdvancedCardContent,
  type AdvancedTextRule,
  type AdvancedWorldBookEntry,
} from '@miniapp/shared';
import { importNotes, type ConvertedCard } from './notes.js';
import { hasContent, isObject, listOf, numberOf, objectOf, textOf, textsOf } from './read.js';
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

/** `/正文/修饰符` 拆开；没有斜杠包裹的整段当正文。 */
export function splitRegex(source: string): { pattern: string; flags: string } {
  const match = /^\/([\s\S]+)\/([a-z]*)$/.exec(source);
  return match ? { pattern: match[1]!, flags: match[2]! } : { pattern: source, flags: '' };
}

function tavernRule(value: Json): AdvancedTextRule {
  const placement = listOf(value.placement);
  const display = value.markdownOnly === true;
  const prompt = value.promptOnly === true;
  return {
    id: textOf(value.id),
    name: textOf(value.scriptName),
    enabled: value.disabled !== true,
    kind: 'replace',
    dialect: 'js',
    // 1 = 玩家输入，2 = AI 回复；斜杠命令、世界书等其他作用点春水没有
    target: [
      ...(placement.includes(2) ? (['ai'] as const) : []),
      ...(placement.includes(1) ? (['user'] as const) : []),
    ],
    layer: display === prompt ? 'display_and_prompt' : display ? 'display' : 'prompt',
    ...splitRegex(textOf(value.findRegex)),
    replacement: textOf(value.replaceString),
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
