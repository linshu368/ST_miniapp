/**
 * 润色拒答的分类（看板口径，用户 12-30 定）：只看模型的拒答原话，原话明确提到未成年、低龄或学生身份才算
 * 「未成年拒答」，没说原因的一律算其他。不看用户草稿：正常写完的草稿里也常有年龄、校园词，拿来判会大量误判。
 *
 * 只用于指标和日志，不影响要不要起兜底。
 */

/** 命中词池后最多留多少字原话。safe-log 单个字符串上限就是 200，超过会整个丢掉 */
export const REFUSAL_TEXT_CHARS = 200;
/** 命中词池后最多再读多久 */
export const REFUSAL_TAIL_MS = 3_000;

/** 大学生、大学校园是成年人，不算 */
const MINOR_ZH =
  /未成年|未满\s*(?:18|十八)|低龄|年幼|幼(?:女|童|儿|态|齿)|儿童|孩童|女童|男童|小孩|孩子|萝莉|正太|小学|初中|高中|中学|高[一二三](?:的|年|班|女|男|生)|(?<!大)学生|(?<!大学)校园/;
/** 1–17 岁，阿拉伯数字或中文数字；前面还有数字的不算（27岁、二十岁、十八岁） */
const MINOR_AGE =
  /(?<!\d)(?:1[0-7]|[1-9])\s*岁|(?<![一二三四五六七八九十百])(?:十[一二三四五六七]?|[一二三四五六七八九])岁/;
const MINOR_EN =
  /\b(?:minors?|under-?age[d]?|child(?:ren)?|kids?|teen(?:s|age[dr]?|agers)?|lolis?|shotas?|(?:high|middle|elementary|primary)[- ]school(?:ers?)?|school-?(?:girl|boy|child)(?:s|ren)?|(?<!(?:college|university) )students?)\b/i;

export function refusalMentionsMinor(text: string): boolean {
  return MINOR_ZH.test(text) || MINOR_AGE.test(text) || MINOR_EN.test(text);
}

/** 拒答原话进日志前：换行压成空格（safe-log 会丢掉带换行的字符串），截到上限 */
export function refusalExcerpt(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, REFUSAL_TEXT_CHARS);
}
