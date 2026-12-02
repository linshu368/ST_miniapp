/**
 * 档案篇幅控制（11-27 第三版，用户定方案 A）。纯函数，无 IO。
 *
 * 为什么由程序算数字：关思考后模型对「近期 30 轮」「超过八成先腾地方」这类要自己算的抽象规则基本不执行
 * （prompt v3 上线后，旧档案过八成时每次反而平均涨 1860 字），但会照着写好的具体数字做。
 * 所以每次并入都在 prompt 末尾附上按本次数据算好的轮次分层和字数上限；超长时带上各板块字数和压缩目标再并一次。
 *
 * 用户定的原则：
 *   - 11-30 用户定：所有板块（含亲密 / 偏好 / 要求）都「新的详细、旧的简化」，已经变了的只留现在的样子；
 *     亲密 / 偏好 / 要求一次不得少于旧档案的一半（11-27 被压到 1/5 时用户说「压缩到一半多差不多」）。
 *     此前这三块「只增不减、不得少于九成」，长会话光这几块就有五千到一万字，档案注定撞上限；
 *   - 剧情板块（人物 / 主线 / 世界观 / 存疑）随时间逐步简化，越早越概括；
 *   - 方案 A：剧情压完仍超时，「持续状态」「主角现状」也可以合并措辞，但仍然生效的内容一条不能少；
 *   - 不由程序删条目；第一版的逐板块精简 54 次 0 成功，已去掉。
 *   - 11-30 用户定 B：接近上限（旧档案到目标的八成）先单独整理一次——剧情板块压到一半、状态板块合并措辞压到八成、
 *     亲密 / 偏好 / 要求压到七成——整理完再并入。原因：第三版只靠并入时附数字，过八成的 167 次并入平均仍比给定上限多 2777 字，
 *     超长重试 128 次只成功 9 次；一次调用既要并两万字新章节又要压旧内容，关思考的模型做不来。
 *   - 11-30 用户定：告诉模型的字数一律是预期的七成（「要求是 1000 字，那么输出是 700 字，不然肯定超过」）——
 *     整理在开思考的情况下只压掉 3%～16%（目标是三分之一），模型对字数要求总是往多了写。
 *     程序校验用的上限不变，只是告诉模型的数字打七折；整理提示词改成「重写成不超过 N 字」的硬要求。
 * 板块按标题关键词找，不按位置：生产 prompt v2 起第一个板块是亲密关系。
 */
import { countChars } from './text.js';

const GUARDED_SECTION = /亲密|偏好|要求/;
const PLOT_SECTION = /人物|主线|世界观|存疑/;
const STATE_SECTION = /持续状态|主角/;
/** 告诉模型的字数 = 预期 × 这个比例（用户定：模型总会超，要求 700 才能得到 1000 左右） */
export const PROMPT_RATIO = 0.7;
const told = (chars: number) => Math.floor(chars * PROMPT_RATIO);
/**
 * 亲密 / 偏好 / 要求一次不得少于旧档案的这个比例：只防整块删掉。
 * 整理时告诉模型的是七成 × 0.7 ≈ 49%，下限必须低于它，否则模型照做反而被拦。
 */
export const GUARDED_MIN_RATIO = 0.35;
/** 旧档案里太短的守护板块不检查：几十字的板块改一句话就会误判 */
const GUARDED_MIN_OLD_CHARS = 200;
/** 旧档案达到目标字数的这个比例，本次不得净增长 */
const NEAR_FULL_RATIO = 0.8;
/** 未接近上限时，每次并入允许的增长 = 新章节字数 × 这个比例 */
const GROWTH_RATIO = 0.1;
/** 超长重试时剧情板块最多压到原来的 60%，状态板块 80%，亲密 / 偏好 / 要求 70% */
const PLOT_FLOOR = 0.6;
const STATE_FLOOR = 0.8;
const GUARDED_FLOOR = 0.7;
const RECENT_TURNS = 30;
const EARLY_AFTER_TURNS = 80;
/**
 * 先整理时的预期：剧情板块压到四成、状态板块压到七成（告诉模型的再打七折：28%、49%）。
 * 12-01 用户：「整理的时候可以改的大胆一点」——此前预期一半 / 八成，成功的 105 次中位只压掉 36%。
 */
const CONDENSE_PLOT_RATIO = 0.4;
const CONDENSE_STATE_RATIO = 0.7;
/** 亲密 / 偏好 / 要求整理到七成：当前状态和尺度基线保留，早期里程碑合并、被取代的旧版本删掉 */
const CONDENSE_GUARDED_RATIO = 0.7;
/** 整理结果的下限：剧情板块不得少于原来的 15%、状态板块不得少于 30%（只防整块删掉）；不足 100 字的板块不查 */
const CONDENSE_PLOT_MIN = 0.15;
const CONDENSE_STATE_MIN = 0.3;
const CONDENSE_MIN_OLD_CHARS = 100;

const title = (heading: string) => heading.replace(/^##\s*/, '');
const quote = (headings: string[]) => headings.map((heading) => `「${title(heading)}」`).join('');

/** 每个板块正文的字数（不含标题行）；找不到的板块记 0 */
export function sectionSizes(content: string, sections: string[]): Map<string, number> {
  const headings = new Set(sections);
  const sizes = new Map(sections.map((heading) => [heading, 0]));
  let current: string | null = null;
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (headings.has(trimmed)) {
      current = trimmed;
      continue;
    }
    if (current) sizes.set(current, sizes.get(current)! + countChars(trimmed));
  }
  return sizes;
}

/** 亲密 / 偏好 / 要求板块被删到不足旧档案一半的第一个；没有就返回 null */
export function guardedShrink(
  oldMemory: string | null,
  output: string,
  sections: string[]
): { heading: string; before: number; after: number } | null {
  if (!oldMemory) return null;
  const before = sectionSizes(oldMemory, sections);
  const after = sectionSizes(output, sections);
  for (const heading of sections) {
    if (!GUARDED_SECTION.test(heading)) continue;
    const old = before.get(heading)!;
    const now = after.get(heading)!;
    if (old >= GUARDED_MIN_OLD_CHARS && now < old * GUARDED_MIN_RATIO) {
      return { heading, before: old, after: now };
    }
  }
  return null;
}

/** 本次输出的字数上限：没接近上限时允许按新章节的十分之一增长；接近上限时不得净增长 */
export function mergeBudget(input: {
  oldChars: number;
  historyChars: number;
  targetChars: number;
}): number {
  const { oldChars, historyChars, targetChars } = input;
  if (oldChars >= targetChars * NEAR_FULL_RATIO) return Math.min(oldChars, targetChars);
  return Math.min(targetChars, oldChars + Math.ceil(historyChars * GROWTH_RATIO));
}

function tierLine(nowTurn: number): string {
  const recentFrom = Math.max(1, nowTurn - RECENT_TURNS + 1);
  const parts = [`现在是 T${nowTurn}。剧情分层：近期 T${recentFrom}–T${nowTurn} 写具体`];
  if (recentFrom > 1) {
    const middleFrom = Math.max(1, nowTurn - EARLY_AFTER_TURNS + 1);
    parts.push(`中期 T${middleFrom}–T${recentFrom - 1} 每件事一句`);
    if (middleFrom > 1) parts.push(`早期 T1–T${middleFrom - 1} 按阶段合并，每个阶段一到两句`);
  }
  return `- ${parts.join('；')}。`;
}

function groups(sections: string[]) {
  return {
    plot: sections.filter(
      (heading) => PLOT_SECTION.test(heading) && !GUARDED_SECTION.test(heading)
    ),
    state: sections.filter(
      (heading) => STATE_SECTION.test(heading) && !GUARDED_SECTION.test(heading)
    ),
    guarded: sections.filter((heading) => GUARDED_SECTION.test(heading)),
  };
}

/** 每次并入都附在 prompt 末尾的篇幅要求（程序按本次数据算好的具体数字） */
export function renderMergeBudget(input: {
  sections: string[];
  nowTurn: number;
  oldChars: number;
  budgetChars: number;
  targetChars: number;
}): string {
  const { guarded } = groups(input.sections);
  const nearFull = input.oldChars >= input.targetChars * NEAR_FULL_RATIO;
  // 没接近上限时模型守得住（第三版 204 次平均比上限还少 189 字），按原数告诉；接近上限时打七折
  const cap = nearFull ? told(input.budgetChars) : input.budgetChars;
  const lines = ['【本次整理的篇幅要求】（程序按本次数据算好的，照做）', tierLine(input.nowTurn)];
  if (input.oldChars === 0) {
    lines.push(`- 本次输出的整份档案不超过 ${cap} 字（不计空白）。`);
  } else {
    lines.push(`- 旧档案 ${input.oldChars} 字。本次输出的整份档案不超过 ${cap} 字（不计空白）。`);
  }
  if (nearFull) {
    lines.push(
      '- 旧档案已接近上限，本次不得净增长：先把各板块里的中期条目改成一事一句、早期条目按阶段合并、' +
        '已经被取代的旧状态删掉，腾出的字数用来并入新章节。'
    );
  }
  if (guarded.length) {
    lines.push(
      `- ${quote(guarded)}也一样新的详细、旧的简化：当前状态、尺度基线和仍然有效的偏好、要求保留，` +
        '被取代的旧版本和早期过程合并或删掉。'
    );
  }
  return lines.join('\n');
}

/**
 * 并入超长后的再并一次：告诉模型上次各板块多少字、每个板块压到多少。
 * 先从剧情板块按大小分摊（每个不低于 60%），不够再分给状态板块（不低于 80%），再不够分给亲密 / 偏好 / 要求（不低于 70%）。
 */
export function renderOverflowRetry(input: {
  sections: string[];
  output: string;
  maxChars: number;
  targetChars: number;
}): string {
  const { plot, state, guarded } = groups(input.sections);
  const sizes = sectionSizes(input.output, input.sections);
  const total = countChars(input.output);
  let need = Math.max(0, total - input.targetChars);
  const caps = new Map<string, number>();
  for (const [headings, floor] of [
    [plot, PLOT_FLOOR],
    [state, STATE_FLOOR],
    [guarded, GUARDED_FLOOR],
  ] as const) {
    const room = headings.reduce((sum, heading) => sum + sizes.get(heading)! * (1 - floor), 0);
    if (need <= 0 || room <= 0) continue;
    const share = Math.min(1, need / room);
    for (const heading of headings) {
      const size = sizes.get(heading)!;
      const cut = Math.ceil(size * (1 - floor) * share);
      if (cut > 0) caps.set(heading, size - cut);
    }
    need -= Math.min(need, room);
  }
  const lines = [
    `【上次输出超长】上次整份 ${total} 字，超过上限 ${input.maxChars} 字。这次整份不超过 ${told(input.targetChars)} 字，这是硬要求，宁可删掉次要内容也不能超。`,
  ];
  for (const [heading, cap] of caps) {
    lines.push(`- ${quote([heading])}上次 ${sizes.get(heading)} 字，这次不超过 ${told(cap)} 字。`);
  }
  lines.push(
    '- 各板块都新的详细、旧的简化：中期一事一句，早期按阶段合并，已经被取代的旧状态删掉；' +
      '当前仍然有效的状态、规则、尺度基线、偏好和要求保留。'
  );
  return lines.join('\n');
}

/** 旧档案到了目标的八成：先单独整理一次再并入 */
export function needsCondense(oldChars: number, targetChars: number): boolean {
  return oldChars >= targetChars * NEAR_FULL_RATIO;
}

/** 整理时每个可压板块的目标字数，以及整份的目标 */
function condenseCaps(oldMemory: string, sections: string[]) {
  const { plot, state, guarded } = groups(sections);
  const sizes = sectionSizes(oldMemory, sections);
  const caps = new Map<string, number>();
  for (const [headings, ratio] of [
    [plot, CONDENSE_PLOT_RATIO],
    [state, CONDENSE_STATE_RATIO],
    [guarded, CONDENSE_GUARDED_RATIO],
  ] as const) {
    for (const heading of headings) caps.set(heading, Math.ceil(sizes.get(heading)! * ratio));
  }
  let total = countChars(oldMemory);
  for (const [heading, cap] of caps) total -= sizes.get(heading)! - cap;
  return { sizes, caps, total };
}

/** 整理压过头的第一个板块（剧情少于 40%、状态少于 70%）；没有就返回 null */
export function overCondensed(
  oldMemory: string,
  output: string,
  sections: string[]
): { heading: string; before: number; after: number } | null {
  const { plot, state } = groups(sections);
  const before = sectionSizes(oldMemory, sections);
  const after = sectionSizes(output, sections);
  for (const [headings, floor] of [
    [plot, CONDENSE_PLOT_MIN],
    [state, CONDENSE_STATE_MIN],
  ] as const) {
    for (const heading of headings) {
      const old = before.get(heading)!;
      const now = after.get(heading)!;
      if (old >= CONDENSE_MIN_OLD_CHARS && now < old * floor)
        return { heading, before: old, after: now };
    }
  }
  return null;
}

/**
 * 先整理的 prompt：不带新章节，只给档案全文和每个板块的字数上限（告诉模型的是预期的七成）。
 * 写法是「重写成不超过 N 字的新档案」+ 删什么写清楚、必须留的只列几项：此前「保留」写得太多，
 * 档案里几乎每条都对得上一条保留规则，模型就不敢删。
 */
export function renderCondensePrompt(input: {
  sections: string[];
  oldMemory: string;
  nowTurn: number;
}): { prompt: string; targetChars: number } {
  const { sizes, caps, total } = condenseCaps(input.oldMemory, input.sections);
  const totalCap = told(total);
  const tiers = tierLine(input.nowTurn)
    .replace(/^- 现在是 T\d+。剧情分层：/, '')
    .replace(/。$/, '');
  const lines = [
    `下面是一部长篇互动小说的《前情档案》，目前 ${countChars(input.oldMemory)} 字，快到上限了。请把它重写成一份**不超过 ${totalCap} 字**（不计空白）的新档案，给后面的新章节腾出地方。`,
    '字数上限是硬要求：宁可删掉次要内容，也不能超字数。大刀阔斧地删，旧的、次要的、已经过去的都可以删。',
    '剧情类板块（人物、主线、世界观、存疑）大胆删：早期剧情一个阶段一句话，次要人物直接删，用不上的设定直接删。',
    '',
    '各板块字数上限（不超过）：',
  ];
  for (const [heading, cap] of caps) {
    if (sizes.get(heading)! === 0) continue;
    lines.push(`- ${quote([heading])}现在 ${sizes.get(heading)} 字，不超过 ${told(cap)} 字。`);
  }
  lines.push(
    '',
    '删什么：',
    '1. 已经变了的只留现在：关系阶段、称呼、尺度、规则、身体状态、偏好、要求有了新版本，旧版本整条删掉。',
    `2. 剧情按时间分层（${tiers}）。过程、经过、对话和描写一律删掉，只留结果。`,
    '3. 亲密关系：每对人物一条；早期里程碑合并成一句"已达成：……"；只具体写最近 30 轮的新进展和当前尺度基线。',
    '4. 用户偏好、其他要求：同类合并成一条，被推翻、撤回的删掉，每条一句话。',
    '5. 人物档案：主要人物每人一条，只写身份、与谁什么关系、现状；次要人物合并成一条或直接删掉。',
    '6. 已解决的伏笔、已完成的任务、已兑现或作废的约定删掉；尚未解决的每条一句。',
    '7. 世界观只留后面剧情还会用到的规则，其余删掉。',
    '',
    '必须留下（可以合并成一句）：当前尺度基线；当前仍然生效的规则、契约和身体状态；尚未兑现的承诺和期限；用户亲手引入的人物、物品、称呼。',
    '写法：人名、地名、称号等专有名词照抄；每条保留 (T编号)，合并时标范围，例如 (T3-T20)；措辞直白，不改成含糊说法；不添加原文没有的信息。',
    '',
    '不需要逐字计数，按条目多少大致估算篇幅即可；拿不准时多删一点。',
    '输出完整档案：全部板块标题按原顺序保留，没有内容的板块写"（无）"。不要输出解释、思考过程或代码块。',
    '',
    '【档案原文】',
    input.oldMemory
  );
  return { prompt: lines.join('\n'), targetChars: totalCap };
}
