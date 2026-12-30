import {
  advancedExpressionWord,
  advancedWordIsRegex,
  advancedWordMatchesAll,
  emptyAdvancedCardContent,
  type AdvancedWorldBookEntry,
  type AdvancedWorldBookGroup,
} from '@miniapp/shared';
import { randomUUID } from 'node:crypto';
import { importNotes, unknownFieldCount, type ConvertedCard } from './notes.js';
import {
  hasContent,
  intIn,
  isObject,
  listOf,
  numberOf,
  objectOf,
  textOf,
  textsOf,
  type Json,
} from './read.js';
import { riliCss } from './rili-css.js';
import { isTriggerPattern, splitTriggerWords } from './trigger-words.js';

/**
 * 日历（RiliAI）导出的 JSON：{title, introPage, prompt:{systemPrompt, headPrompt, rearPrompt, lorebook}, injectStyles}。
 * 春水也能导入它，字段对应照春水（探测卡逐项对过），只有三处不照搬，因为春水那样会让原卡失效：
 *   1. 春水不管是不是正则都按逗号切开，`.{0,56}` 会断成两截；我们只拆普通词，见 trigger-words.ts。
 *   2. 春水丢掉排除词；我们写进触发表达式。
 *   3. `(?s).*` 是作者用来「每轮都带」的写法，春水当成普通文字、永远不触发；我们转成常驻。
 */
const KNOWN = new Set([
  'title',
  'description',
  'background',
  'cover',
  'introPage',
  'prompt',
  'injectStyles',
  'language',
  'cardsTags',
  // 作者写给老玩家看的更新说明，不影响玩
  'changelog',
  // 平台自己的编号、时间和统计，不是作者写的内容
  'id',
  'authorId',
  'createdAt',
  'updatedAt',
  'initPublicAt',
  'options',
  'assistantRegexReplace',
]);
const KNOWN_PROMPT = new Set(['systemPrompt', 'headPrompt', 'rearPrompt', 'lorebook']);

const AREAS: Record<string, number> = { system: 2, user: 3, assistant: 4 };
const POSITIONS: Record<string, number> = { system: 1, user: 2 };
/** 0 表示没设置；春水换成 5，照它来 */
const DEFAULT_SCAN_DEPTH = 5;

/** 提示词里没写的那几项，文件里连字段都没有，所以有任意一项就认 */
export function isOtherPlatform(raw: Json): boolean {
  const { prompt } = raw;
  return 'introPage' in raw && isObject(prompt) && [...KNOWN_PROMPT].some((name) => name in prompt);
}

export function convertOtherPlatform(raw: Json): ConvertedCard {
  const prompt = objectOf(raw.prompt);
  const lorebook = listOf(prompt.lorebook).filter(isObject);
  const content = emptyAdvancedCardContent();
  const groups = folderGroups(lorebook);
  const images = [textOf(raw.cover), textOf(raw.background)];
  const [cover, background] = images.map((ref) => (isLink(ref) ? ref : ''));
  const language = textOf(raw.language);
  content.info = {
    ...content.info,
    title: textOf(raw.title),
    summary: textOf(raw.description),
    tags: listOf(raw.cardsTags)
      .map((item) => textOf(objectOf(objectOf(item).tag).name))
      .filter(Boolean),
    language: !language || language === 'zh' ? content.info.language : language,
    content_rating: typeof raw.containsNSFW === 'boolean' ? (raw.containsNSFW ? 2 : 1) : null,
  };
  content.prompt = {
    ...content.prompt,
    system_prompt: textOf(prompt.systemPrompt),
    pre_prompt: textOf(prompt.headPrompt),
    post_prompt: textOf(prompt.rearPrompt),
    world_book: lorebook.map((item) => convertEntry(item, groups)),
    world_book_groups: [...groups.values()],
  };
  content.display = {
    ...content.display,
    guide_html: textOf(raw.introPage),
    custom_css: riliCss(textOf(raw.injectStyles)),
    css_compat_mode: 'author-wins',
    cover: cover!,
    background_desktop: background!,
  };
  return {
    source: 'other',
    content,
    notes: importNotes({
      // 文件里只有对方平台的图片编号，没有地址，取不到图
      images: images.filter((ref) => ref && !isLink(ref)).length,
      text_rules: hasContent(raw.assistantRegexReplace) ? 1 : 0,
      unknown_fields:
        unknownFieldCount(raw, KNOWN) +
        unknownFieldCount(prompt, KNOWN_PROMPT) +
        (listOf(objectOf(raw.options).items).length ? 1 : 0),
    }),
  };
}

const isLink = (ref: string) => /^https?:\/\//i.test(ref);

const MAX_GROUPS = 200;
/** 文件夹转成分组，只影响编辑时的整理 */
function folderGroups(lorebook: Json[]): Map<string, AdvancedWorldBookGroup> {
  const names = [...new Set(lorebook.map(({ folder }) => textOf(folder)).filter(Boolean))];
  return new Map(names.slice(0, MAX_GROUPS).map((name) => [name, { id: randomUUID(), name }]));
}

function convertEntry(
  value: Json,
  groups: ReadonlyMap<string, AdvancedWorldBookGroup>
): AdvancedWorldBookEntry {
  const folder = textOf(value.folder);
  const group = groups.get(folder);
  const words = splitTriggerWords(textsOf(value.triggerWords));
  const all = value.triggerWordsType === 'AND';
  // 含 | 和带斜杠的不用标，其余写成正则的要标上才会按正则
  const useRegex = words.some(
    (word) =>
      !word.includes('|') &&
      !word.trim().startsWith('/') &&
      isTriggerPattern(word) &&
      advancedWordIsRegex(word)
  );
  const always = all
    ? words.length > 0 && words.every(advancedWordMatchesAll)
    : words.some(advancedWordMatchesAll);
  const mapped = (source: unknown, table: Record<string, number>, fallback: number) => {
    const values = textsOf(source).flatMap((name) => table[name] ?? []);
    return values.length ? [...new Set(values)] : [fallback];
  };
  // 春水的 priority 不影响先后（实测）；对方平台怎么用还不知道，原样带着
  const priority = numberOf(value.priority, 0);
  return {
    ...(priority ? { priority } : {}),
    ...(group ? { categoryId: group.id } : {}),
    name: folder,
    content: textOf(value.content),
    enabled: value.enabled === true,
    constant: always,
    keys: words,
    secondaryKeys: [],
    logic: all ? 1 : 2,
    useRegex,
    triggerExpression: excludeExpression(value, words, { all, useRegex }),
    triggerAreas: mapped(value.triggerRange, AREAS, 1),
    scanDepth: intIn(value.scanDepth, 0, 10_000, 0) || DEFAULT_SCAN_DEPTH,
    probability: Math.min(100, Math.max(0, numberOf(value.probability, 100))),
    insertionOrder: 0,
    insertionPositions: mapped(value.impactRange, POSITIONS, 1),
  };
}

/** 有排除词只能写成表达式：`(甲 OR 乙) AND NOT (丙)`；没有就留空，用关键词。 */
function excludeExpression(
  value: Json,
  words: string[],
  { all, useRegex }: { all: boolean; useRegex: boolean }
): string {
  const clean = (list: string[]) =>
    list.filter((word) => word.trim()).map((word) => advancedExpressionWord(word.trim(), useRegex));
  const exclude = clean(splitTriggerWords(textsOf(value.blackListWords)));
  if (!exclude.length) return '';
  const join = (list: string[], every: boolean) => `(${list.join(every ? ' AND ' : ' OR ')})`;
  const keys = clean(words);
  const not = `NOT ${join(exclude, value.blackListWordsType === 'AND')}`;
  return keys.length ? `${join(keys, all)} AND ${not}` : '';
}
