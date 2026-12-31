/** 玩家说一句想要的效果，帮他写成三种提示词。写法和写卡辅助一样：空的从头写，有内容就只改要改的地方。 */
import {
  CARD_MOD_ASSIST_REFUSED,
  CARD_MOD_LIMITS,
  type AssistCardModData,
  type AssistCardModRequest,
  type CardModPrompts,
} from '@miniapp/shared';
import { callAssist, type AssistReport } from '../advanced-card/assist/calls.js';
import { applyEdits, AssistOutputError, EDIT_FORMAT } from '../advanced-card/assist/edits.js';
import { cardModFailure } from './repository.js';

const PARTS = [
  ['system_prompt', '系统提示词'],
  ['pre_prompt', '前置提示词'],
  ['post_prompt', '后置提示词'],
] as const;
const TITLE = '名称';
const TITLE_CHARS = 20;
/** 不用中文记号：写成「写不了」时，模型会拿它去填用不到的位置，正常要求也被当成拒绝 */
const REFUSED = 'REFUSE_MINOR';

const WRITE = `你帮玩家写 MOD：一小份附加要求，叠在角色扮演故事上，写故事的模型每一轮都会读到。玩家只说得出大概想要的效果，你把它写成模型照着就能做到的要求。

三个位置，按内容归位：
- 系统提示词：放在最前面，一直有效。下面两处不收的都写这里。
- 前置提示词：贴在玩家每句话的前面。眼下的季节、天气、时间、处境写这里。
- 后置提示词：贴在玩家每句话的后面，离回复最近，模型最听。字数、结尾和格式、绝对不能做的事写这里，总共不超过 100 字。

怎么写：
- 多数想法只用得到一个位置，用不到的位置里什么都不放。同一个意思只写一次。
- 每条都是能照着做、能检查有没有做到的动作：写什么、不写什么、写多少。不写“更生动”“更有代入感”这类空话。
- 直接对写故事的模型说话，用短句，一条一行，一般一到三条就够，总共不超过 150 字。不解释理由，不写标题。
- 玩家的角色写作 {{user}}，故事里的角色写作“角色”。玩家说“我”就是在说 {{user}}：“我叫…”“我是…”要写成 {{user}} 的名字和身份，说到的每一点都写进去，让角色照着对待 {{user}}。
- 玩家要控制回复长短时，写上玩家说的数字，再加一句“宁可少写次要内容，不要超过”。玩家没提长短就不写字数。

下面三条是对你的要求，不要写进 MOD：
- 每一条都要能在玩家的话里找到出处。玩家没提的人称、句式、文风、节奏、态度、人物、剧情，一条都不加；写完检查一遍，找不到出处的删掉，只剩一条也可以。
- 要求只对着角色和叙述提，不给 {{user}} 安排动作、台词、心理。玩家没说“别替我说话”这类话，就不要加“不写 {{user}}”的禁令。
- 只有一种情况不写：玩家要把未满 18 岁的人写进色情或性暗示内容。这时整个回复只有 ${REFUSED} 这一行。其他要求都照常写，说得笼统就挑最可能想要的效果写。`;

const tag = (name: string, text = '') => `<${name}>${text}</${name}>`;
const WHOLE = `按这个格式输出，三个位置的标记都要有，用不到的标记之间什么都不写，格式外不写任何字：
${tag(TITLE, '四到八个字，说清效果')}
${PARTS.map(([, name]) => tag(name, '\n…\n')).join('\n')}`;

const EDIT = `玩家已经写了一些内容。只按这次说的改，没提到的一个字都不动。不要重写整份，只输出要改的地方，每处一段，格式：
${EDIT_FORMAT.open}
（从现有内容里一字不差地抄一小段，必须在全文中只出现一次）
${EDIT_FORMAT.middle}
（改成什么）
${EDIT_FORMAT.close}
要加新内容，就抄下插入位置旁边的一小段（可以是 <后置提示词> 这样的标记），在“改成什么”里带上它和新内容。标记本身不能删。除了这些段落，不写任何字。`;

const sheetOf = (current: CardModPrompts) =>
  PARTS.map(([key, name]) => tag(name, `\n${current[key]}\n`)).join('\n');
const isBlank = (current: CardModPrompts) => PARTS.every(([key]) => !current[key].trim());

export function modAssistMessages({ ask, earlier, current }: AssistCardModRequest) {
  const blank = isBlank(current);
  const parts = [
    blank ? '' : `现有内容：\n${sheetOf(current)}`,
    earlier.length
      ? `玩家之前说过（已经改好了）：\n${earlier.map((line) => `- ${line}`).join('\n')}`
      : '',
    `玩家这次说：${ask}`,
  ];
  return {
    system: `${WRITE}\n\n${blank ? WHOLE : EDIT}`,
    user: parts.filter(Boolean).join('\n\n'),
  };
}

/** 用不到的位置，有的模型不留空，写个「无」「…」占着 */
const NOTHING = /^[（(【[]?(无|空|留空|不写|不需要|…+|\.{3,})[）)】\]]?$/;
const partOf = (text: string, name: string): string | undefined =>
  new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1]?.trim().replace(NOTHING, '');

export function readModAssist(
  current: CardModPrompts,
  output: string
): AssistCardModData & { edits: number } {
  // 改已有内容时，模型会把记号写进修改块里，所以不要求整份只有它
  if (output.includes(REFUSED)) throw cardModFailure(CARD_MOD_ASSIST_REFUSED);
  const { content, edits } = isBlank(current)
    ? { content: output.replace(/\r\n?/g, '\n'), edits: 0 }
    : applyEdits(sheetOf(current), output);
  const prompts = { ...current };
  for (const [key, name] of PARTS) {
    const text = partOf(content, name);
    if (text === undefined) throw new AssistOutputError('part_missing');
    // 没改到的原样还回去，首尾的空行也不动
    if (text !== current[key].trim()) prompts[key] = text;
  }
  if (isBlank(prompts)) throw new AssistOutputError('empty');
  if (PARTS.reduce((sum, [key]) => sum + prompts[key].length, 0) > CARD_MOD_LIMITS.chars)
    throw new AssistOutputError('too_long');
  const title = edits ? '' : (partOf(content, TITLE) ?? '').slice(0, TITLE_CHARS);
  return { title, ...prompts, edits };
}

export async function runModAssist(
  request: AssistCardModRequest,
  signal: AbortSignal
): Promise<{ data: AssistCardModData | null; report: AssistReport }> {
  const { result, report } = await callAssist({
    lane: 'card_mod',
    mode: isBlank(request.current) ? 'whole' : 'edit',
    messages: modAssistMessages(request),
    read: (output) => readModAssist(request.current, output),
    signal,
  });
  if (!result) return { data: null, report };
  const { title, system_prompt, pre_prompt, post_prompt } = result;
  return { data: { title, system_prompt, pre_prompt, post_prompt }, report };
}
