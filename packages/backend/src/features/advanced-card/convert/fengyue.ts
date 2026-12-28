import { emptyAdvancedCardContent } from '@miniapp/shared';
import { importNotes, unknownFieldCount, type ConvertedCard } from './notes.js';
import { hasContent, intIn, isObject, listOf, objectOf, textOf, type Json } from './read.js';

/**
 * 风月导出的 JSON：每次导出字段名都会换一套写法，只能按别名认。
 * 别名来自两份真卡与春水文件的逐项对照；世界书和规则条目的内部写法还没见过样本，
 * 有内容时只报条数，不猜着转（原文件留底，确认写法后可以重新转换）。
 */
const ALIASES = {
  title: ['ttl', 'nm', 'name', 'title'],
  summary: ['abs_txt', 'sum_info', 'summary'],
  guide: ['description', 'descr', 'desc'],
  persona: ['ppt', 'pre_pt'],
  pre: ['ptx', 'pre_text', 'pre_txt'],
  post: ['posttxt', 'post_tx'],
  css: ['builtCss', 'inner_css'],
  opening: ['opening', 'opening_statement', 'ost'],
  tags: ['labels', 'lbls'],
  cover: ['cover', 'cov'],
  backgroundDesktop: ['bg_img', 'bg_image'],
  backgroundMobile: ['bg_mb'],
  worldBook: ['world_book', 'wb'],
  textRules: ['regex_rp', 'rgx_rep', 'rrep'],
  shortcuts: ['shortcut_commands', 'short_cmds', 'sc_cmds'],
  suggestedQuestions: ['suggest_q', 'sq', 'suggested_questions'],
  cg: ['cgb', 'image_bk', 'cg_bk'],
  bgm: ['msc', 'music', 'bgm'],
  messageCount: ['default_sent_message_count', 'default_msg_count'],
  language: ['lang', 'locale'],
} as const;
/** 平台自己的设置，不是作者内容，不提示。摘要设置第 4 步从原文件里取。 */
const PLATFORM_FIELDS = [
  'sug_q_aa',
  'suggested_questions_after_answer',
  'ext',
  'extend',
  'tmp_val',
  'cov_tn',
  'cvr_tiny',
  'ai_s_config',
  'ai_summary_config',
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
  const messages = pick(raw, ALIASES.messageCount);
  const opening = text(ALIASES.opening);
  content.info = {
    ...content.info,
    title: text(ALIASES.title),
    summary: text(ALIASES.summary),
    tags: listOf(pick(raw, ALIASES.tags))
      .map((tag) => textOf(objectOf(tag).name))
      .filter(Boolean),
    language: text(ALIASES.language) || content.info.language,
  };
  content.prompt = {
    ...content.prompt,
    system_prompt: text(ALIASES.persona),
    pre_prompt: text(ALIASES.pre),
    post_prompt: text(ALIASES.post),
    // 风月按消息条数算，春水按轮算：一问一答是一轮
    history_rounds:
      typeof messages === 'number'
        ? intIn(Math.ceil(messages / 2), 0, 50, content.prompt.history_rounds)
        : content.prompt.history_rounds,
  };
  content.display = {
    ...content.display,
    guide_html: text(ALIASES.guide),
    custom_css: text(ALIASES.css),
    cover: text(ALIASES.cover),
    background_desktop: text(ALIASES.backgroundDesktop),
    background_mobile: text(ALIASES.backgroundMobile),
    openings: opening ? [{ user: opening, ai: '' }] : [],
  };
  return {
    source: 'fengyue',
    content,
    notes: importNotes({
      cg: count(ALIASES.cg),
      bgm: hasContent(pick(raw, ALIASES.bgm)) ? 1 : 0,
      shortcuts: count(ALIASES.shortcuts),
      suggested_questions: count(ALIASES.suggestedQuestions),
      world_book: count(ALIASES.worldBook),
      text_rules: count(ALIASES.textRules),
      unknown_fields: unknownFieldCount(raw, KNOWN),
    }),
  };
}
