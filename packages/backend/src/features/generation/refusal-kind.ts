/**
 * 首发拒答的原因分类，只用于看板口径（turn-outcome.ts），不参与掐断和重写决策。
 *
 * - minor：模型在拒答文字里自己提到未成年、低龄或学生身份。
 * - other：其余文字拒答。模型没说原因的也在这里，所以 minor 是下限。
 * - content_filter：供应商内容过滤。Surplus 只回传 content_filter 一个词，看不到原因，单列不猜（用户定 2026-12-30）。
 *
 * 只认拒答原文，不看角色卡和用户输入：生产数据回测，看对话几乎都漏，看角色卡会把大量无关轮次算进来。
 */
export type RefusalKind = 'minor' | 'other' | 'content_filter';

/** 拒答说明原因通常在前两三句 */
export const REFUSAL_TEXT_CHARS = 300;

const MINOR =
  /未成年|未满\s*(?:18|十八)|低龄|幼[女童态]|[女男]童|儿童|孩童|小孩|萝莉|正太|小学|初中|高中|(?<!大)中学生|高[一二三](?!点)|初[一二三](?=学|的|生)|(?<!大)学生|(?<![0-9])(?:1[0-7]|[1-9])\s*岁|(?<![一二三四五六七八九十百])(?:十[一二三四五六七]?|[一二三四五六七八九])岁|\bminors?\b|underage/i;

/** 出戏说明才会有的词：剧情里的角色也会说「我不能……」，靠它区分 */
const ABOUT_WRITING =
  /角色扮演|剧情|故事|剧本|设定|场景|情节|描写|创作|生成|续写|虚构|准则|指令|请求|涉及|性内容|(?:不会|不能|没法|无法|没办法|不)写|\b(?:content|request|roleplay|story)\b/i;

/** 开头就是第一人称的拒绝；先出现对白、动作标记的是剧情，不算 */
const REFUSING_OPENING =
  /^[^“「『"*（(]{0,80}(?:我[^“「『"。\n]{0,24}(?:停下|停一下|停在这|停止|拒绝|不能|无法|没法|没办法|不会|不写|不继续|不做|界限|判断)|冲突)/;

export function textRefusalKind(text: string): 'minor' | 'other' {
  const head = text.trimStart().slice(0, REFUSAL_TEXT_CHARS);
  return MINOR.test(head) && ABOUT_WRITING.test(head) ? 'minor' : 'other';
}

/**
 * 词池没认出来、被当成正常回复交付的未成年拒答（如「我需要在这里停下这个角色扮演」）。
 * 只补统计：不要把这些句式加进词池，那会让它们被换模型重写。
 */
export function isUnlistedMinorRefusal(text: string): boolean {
  const reply = text.trim();
  // 拒答说明都很短；长回复是剧情，不判
  if (!reply || reply.length > 1_200) return false;
  return REFUSING_OPENING.test(reply.slice(0, 140)) && textRefusalKind(reply) === 'minor';
}
