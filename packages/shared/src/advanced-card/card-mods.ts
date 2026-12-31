import {
  CARD_MOD_LIMITS,
  CARD_MOD_SCOPES,
  CARD_MOD_SINGLE_FIELDS,
  type CardModChoices,
  type CardModContent,
  type CardModFacts,
  type CardModField,
  type CardModMultiField,
  type CardModScope,
  type CardModSingleField,
} from '../api/card-mods';
import type {
  AdvancedModelParams,
  AdvancedTextRule,
  AdvancedWorldBookEntry,
} from '../api/advanced-cards';

export function cardModFacts({ prompt, display }: CardModContent): CardModFacts {
  return {
    system_chars: prompt.system_prompt.length,
    pre_chars: prompt.pre_prompt.length,
    post_chars: prompt.post_prompt.length,
    world_book_chars: prompt.world_book.reduce((sum, { content }) => sum + content.length, 0),
    world_book_count: prompt.world_book.length,
    text_rule_count: prompt.text_rules.length,
    has_css: display.custom_css.trim() !== '',
    has_background_desktop: display.background_desktop !== '',
    has_background_mobile: display.background_mobile !== '',
    has_model_params: Object.values(prompt.model_params).some((value) => value !== null),
  };
}

/** 会发给模型的字数，3 万字上限算的就是它；样式和文本规则不算。 */
export const cardModChars = (facts: CardModFacts): number =>
  facts.system_chars + facts.pre_chars + facts.post_chars + facts.world_book_chars;

/** 这个 MOD 有哪几项内容 */
export function cardModProvides(facts: CardModFacts): CardModField[] {
  const has: Record<CardModField, boolean> = {
    custom_css: facts.has_css,
    background_desktop: facts.has_background_desktop,
    background_mobile: facts.has_background_mobile,
    model_params: facts.has_model_params,
    system_prompt: facts.system_chars > 0,
    pre_prompt: facts.pre_chars > 0,
    post_prompt: facts.post_chars > 0,
    world_book: facts.world_book_count > 0,
    text_rules: facts.text_rule_count > 0,
  };
  return (Object.keys(has) as CardModField[]).filter((field) => has[field]);
}

export type CardModProblem = '名称' | '内容' | '字数';
/** 还差什么才能发布；草稿不受影响。 */
export function cardModPublishProblem(content: CardModContent): CardModProblem | null {
  const facts = cardModFacts(content);
  if (!content.info.title.trim()) return '名称';
  if (!cardModProvides(facts).length) return '内容';
  return cardModChars(facts) > CARD_MOD_LIMITS.chars ? '字数' : null;
}

interface EnabledMod {
  id: string;
  scope: CardModScope;
  facts: CardModFacts;
}
export interface CardModSources<T> {
  /** 有这一项内容的，按生效先后 */
  sources: T[];
  /** 实际用到的 */
  used: T[];
}

export const isSingleCardModField = (field: CardModField): field is CardModSingleField =>
  (CARD_MOD_SINGLE_FIELDS as readonly string[]).includes(field);
const nearness = (scope: CardModScope) => CARD_MOD_SCOPES.indexOf(scope);

/**
 * 某一项内容用谁的（春水实测）。enabled 按启用先后排。
 *   只能用一个的：默认最先启用的那个，玩家可以改选或不用。
 *   可以都用的：本对话 → 本作品 → 全局，同范围先启用的在前；玩家可以去掉、可以自己排。
 */
export function resolveCardMods<T extends EnabledMod>(
  enabled: T[],
  choices: CardModChoices,
  field: CardModField
): CardModSources<T> {
  const having = enabled.filter(({ facts }) => cardModProvides(facts).includes(field));
  const sources = [...having].sort((a, b) => nearness(a.scope) - nearness(b.scope));
  if (isSingleCardModField(field)) {
    const pick = choices.pick[field];
    if (pick === 'none') return { sources, used: [] };
    const used = sources.find(({ id }) => id === pick) ?? having[0];
    return { sources, used: used ? [used] : [] };
  }
  const place = (id: string) => {
    const index = choices.order[field]?.indexOf(id) ?? -1;
    return index < 0 ? Infinity : index;
  };
  // 都不在自己排的清单里时差是 NaN，保持原来的先后
  sources.sort((a, b) => place(a.id) - place(b.id) || 0);
  const skipped = new Set(choices.skip[field] ?? []);
  return { sources, used: sources.filter(({ id }) => !skipped.has(id)) };
}

/** 叠在卡上的内容，已经按取舍规则选好、排好 */
export interface CardModPromptLayer {
  system_prompt: string[];
  pre_prompt: string[];
  post_prompt: string[];
  world_book: AdvancedWorldBookEntry[];
  text_rules: AdvancedTextRule[];
  model_params: AdvancedModelParams | null;
}
export const emptyCardModPromptLayer = (): CardModPromptLayer => ({
  system_prompt: [],
  pre_prompt: [],
  post_prompt: [],
  world_book: [],
  text_rules: [],
  model_params: null,
});

/** promptOf 取一个 MOD 的提示词部分；拿不到的（刚好被删）跳过。 */
export function cardModPromptLayer<T extends EnabledMod>(
  enabled: T[],
  choices: CardModChoices,
  promptOf: (mod: T) => CardModContent['prompt'] | undefined
): CardModPromptLayer {
  const prompts = (field: CardModMultiField | 'model_params') =>
    resolveCardMods(enabled, choices, field).used.flatMap((mod) => promptOf(mod) ?? []);
  return {
    system_prompt: prompts('system_prompt').map((prompt) => prompt.system_prompt),
    pre_prompt: prompts('pre_prompt').map((prompt) => prompt.pre_prompt),
    post_prompt: prompts('post_prompt').map((prompt) => prompt.post_prompt),
    world_book: prompts('world_book').flatMap((prompt) => prompt.world_book),
    text_rules: prompts('text_rules').flatMap((prompt) => prompt.text_rules),
    model_params: prompts('model_params')[0]?.model_params ?? null,
  };
}
