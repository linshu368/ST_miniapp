import {
  ADVANCED_CARD_LIMITS,
  emptyAdvancedCardContent,
  type AdvancedWorldBookEntry,
  type AdvancedWorldBookGroup,
} from '@miniapp/shared';
import { fengyueCss } from './fengyue-css.js';
import { importNotes, unknownFieldCount, type ConvertedCard } from './notes.js';
import {
  hasContent,
  intIn,
  isObject,
  listOf,
  numberOf,
  objectOf,
  textOf,
  type Json,
} from './read.js';

/**
 * 风月导出的 JSON：每个字段固定有五种写法，每次导出随机用一种，只能按别名认。
 * 别名来自 2026-12-30 的 113 张真卡：每组别名在每张卡里恰好出现一个，每种写法都出现过十次以上。
 */
const ALIASES = {
  title: ['nm', 'app_name', 'name', 'ttl', 'title'],
  summary: ['abstract', 'smry', 'abs_txt', 'sum_info', 'summary'],
  guide: ['dsc', 'desc', 'descr', 'intro', 'description'],
  persona: ['pre_prompt', 'ppt', 'pre_pt', 'prpt', 'prompt_pre'],
  pre: ['pre_tx', 'ptx', 'prefix_txt', 'pre_text', 'pretxt', 'pre_txt'],
  post: ['post_text', 'post_tx', 'potx', 'posttxt', 'suffix_txt'],
  css: ['inner_css', 'builtCss', 'builtInCss', 'built_in_css', 'bicss'],
  opening: ['greet_st', 'ost', 'open_st', 'opening_statement', 'opening'],
  tags: ['lbls', 'labels', 'tags', 'tag_list', 'tg'],
  cover: ['cover_img', 'cvr_url', 'cover', 'cvr', 'cov'],
  backgroundDesktop: ['bg_image', 'bgi', 'back_img', 'bg_img', 'bgimg'],
  backgroundMobile: ['bg_mb', 'bgmob', 'bg_m', 'bg_mobile', 'mobile_bg'],
  worldBook: ['world_book', 'wb', 'lore_bk', 'world_bk', 'wbook'],
  textRules: ['rrep', 'regex_replaces', 're_replaces', 'rgx_rep', 'regex_rp'],
  shortcuts: ['shortcut_commands', 'short_cmds', 'scmd', 'sc_cmds', 'shortcut_cmd'],
  suggestedQuestions: ['suggested_questions', 'sugg_ques', 'suggest_q', 'sq', 'sug_q'],
  cg: ['cg_book', 'cgb', 'cg_bk', 'image_bk', 'img_book'],
  bgm: ['bgmusic', 'music', 'msc', 'bg_music', 'bgm'],
  language: ['lang', 'lc', 'language', 'locale', 'lng'],
} as const;
/** 平台自己的设置，不是作者内容，不提示。带几条历史、怎么摘要由我们的会话记忆统一处理。 */
const PLATFORM_FIELDS = [
  // 封面小图
  ...['cov_tn', 'cover_tiny', 'cover_sm', 'ctny', 'cvr_tiny'],
  // 每轮回复后要不要自动给推荐问题
  ...['suggested_questions_after_answer', 'sqaa', 'sug_q_aa', 'suggest_q_after', 'sq_after'],
  ...['def_sent_cnt', 'dsmc', 'def_msg_cnt', 'default_sent_message_count', 'default_msg_count'],
  ...['ai_s_config', 'ai_summary_config', 'summary_config'],
  ...['ext', 'extend', 'ext_cfg', 'tmp_val'],
];
const KNOWN = new Set<string>([...Object.values(ALIASES).flat(), ...PLATFORM_FIELDS]);

const present = (raw: Json, names: readonly string[]) => names.some((name) => name in raw);
/** 同一含义有几个别名都在时，取有内容的那个。 */
function pick(raw: Json, names: readonly string[]): unknown {
  const values = names.filter((name) => name in raw).map((name) => raw[name]);
  return values.find((value) => typeof value === 'number' || hasContent(value)) ?? values[0];
}

export function isFengyue(raw: Json): boolean {
  return (
    present(raw, ALIASES.css) &&
    ALIASES.tags.some((name) => Array.isArray(raw[name]) && raw[name].every(isObject))
  );
}

export function convertFengyue(raw: Json): ConvertedCard {
  const text = (names: readonly string[]) => textOf(pick(raw, names));
  const count = (names: readonly string[]) => listOf(pick(raw, names)).length;
  const content = emptyAdvancedCardContent();
  const opening = text(ALIASES.opening);
  const language = text(ALIASES.language);
  const book = listOf(pick(raw, ALIASES.worldBook));
  const entries = book.filter(isObject).filter((entry) => typeof entry.value === 'string');
  const groups = entryGroups(entries);
  const questions = listOf(pick(raw, ALIASES.suggestedQuestions));
  const suggested = questions.filter((item): item is string => typeof item === 'string');
  content.info = {
    ...content.info,
    title: text(ALIASES.title),
    summary: text(ALIASES.summary),
    tags: listOf(pick(raw, ALIASES.tags))
      .map((tag) => textOf(objectOf(tag).name))
      .filter(Boolean),
    language: !language || language === 'zh-Hans' ? content.info.language : language,
  };
  content.prompt = {
    ...content.prompt,
    system_prompt: text(ALIASES.persona),
    pre_prompt: text(ALIASES.pre),
    post_prompt: text(ALIASES.post),
    world_book: entries.map((entry) => convertEntry(entry, groups)),
    world_book_groups: [...groups.values()],
  };
  content.display = {
    ...content.display,
    guide_html: text(ALIASES.guide),
    custom_css: fengyueCss(text(ALIASES.css)),
    css_compat_mode: 'author-wins',
    origin: 'fengyue',
    cover: text(ALIASES.cover),
    background_desktop: text(ALIASES.backgroundDesktop),
    background_mobile: text(ALIASES.backgroundMobile),
    openings: opening ? [{ user: opening, ai: '' }] : [],
    suggested_questions: suggested,
  };
  return {
    source: 'fengyue',
    content,
    notes: importNotes({
      cg: count(ALIASES.cg),
      bgm: hasContent(pick(raw, ALIASES.bgm)) ? 1 : 0,
      shortcuts: count(ALIASES.shortcuts),
      suggested_questions: questions.length - suggested.length,
      world_book: book.length - entries.length,
      text_rules: count(ALIASES.textRules),
      unknown_fields: unknownFieldCount(raw, KNOWN),
    }),
  };
}

/** 分组只影响编辑时的整理 */
function entryGroups(entries: Json[]): Map<string, AdvancedWorldBookGroup> {
  const names = [...new Set(entries.map(({ group }) => textOf(group)).filter(Boolean))];
  return new Map(
    names
      .slice(0, ADVANCED_CARD_LIMITS.worldBookGroups)
      .map((name, at) => [name, { id: `cat_${at + 1}`, name }])
  );
}

/** 春水的编号，按风月的位从小到大排；一位都没有用默认值 */
const bits = (value: unknown, table: ReadonlyArray<[number, number]>, fallback: number[]) => {
  const areas = table.filter(([bit]) => numberOf(value, 0) & bit).map(([, code]) => code);
  return areas.length ? areas : fallback;
};
/** 触发区域：2 = 玩家的话、4 = AI 的回复 */
const AREAS: ReadonlyArray<[number, number]> = [
  [2, 3],
  [4, 4],
];
/** 插入位置：1 = 人设那段、2 = 前置词、4 = 后置词 */
const POSITIONS: ReadonlyArray<[number, number]> = [
  [1, 1],
  [2, 2],
  [4, 3],
];
/** 匹配方式 3 = 正则 */
const MATCH_REGEX = 3;

/**
 * 换算用中性探测卡导进春水再导出量的（`风月世界书探测.json`，32 条覆盖每种编号）。
 * 触发词写成 `_or_甲@wb@乙`：`_and_` 是都要命中，`@wb@` 隔开几个词。
 */
function convertEntry(
  value: Json,
  groups: ReadonlyMap<string, AdvancedWorldBookGroup>
): AdvancedWorldBookEntry {
  const key = textOf(value.key);
  const group = groups.get(textOf(value.group));
  return {
    ...(group ? { categoryId: group.id } : {}),
    name: '',
    content: textOf(value.value),
    enabled: value.enable === true,
    constant: false,
    keys: key
      .replace(/^_(?:or|and)_/, '')
      .split('@wb@')
      .map((word) => word.trim())
      .filter(Boolean),
    secondaryKeys: [],
    logic: key.startsWith('_and_') ? 1 : 2,
    useRegex: value.match_type === MATCH_REGEX,
    triggerExpression: '',
    triggerAreas: bits(value.key_region, AREAS, [3, 4]),
    scanDepth: intIn(value.depth, 0, 10_000, 0),
    // 0 按 100 处理
    probability: Math.min(100, Math.max(0, numberOf(value.probability, 0))) || 100,
    insertionOrder: numberOf(value.sort, 0),
    insertionPositions: bits(value.value_region, POSITIONS, [1]),
  };
}
