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
const REFUSED = '【写不了】';

const WRITE = `你帮玩家写 MOD：一小份附加要求，叠在角色扮演故事上，写故事的模型每一轮都会读到。玩家只说得出大概想要的效果，你把它写成模型照着就能做到的要求。

三个位置：
- 系统提示词：放在最前面。写文风、规则、玩家的身份这类一直有效的要求。
- 前置提示词：贴在玩家每句话的前面。写每一轮都要先想到的事。
- 后置提示词：贴在玩家每句话的后面，离回复最近，模型最听。写字数、格式、绝对不能做的事，总共不超过 100 字。

要求：
- 只写做到这个效果需要的。用得到哪个位置就写哪个，用不到的留空；多数想法写一到两处就够，同一条不要重复写在两处。
- 每条都是能照着做、能检查有没有做到的动作：写什么、不写什么、写多少。不写“更生动”“更有代入感”这类空话。
- 直接对写故事的模型说话，用短句，一条一行，总共不超过 300 字。不解释理由，不写标题。
- 玩家的角色写作 {{user}}，故事里的角色写作“角色”。这份 MOD 要能用在任何作品上，玩家没说到的人物、剧情、设定不要编。
- 玩家要控制回复长短时，写给模型的数字按玩家说的七成写，并写明“宁可少写次要内容，不要超过”。
- 玩家要求把未满 18 岁的人写进色情或性暗示内容时，只输出 ${REFUSED}，别的都不写。`;

const tag = (name: string, text = '') => `<${name}>${text}</${name}>`;
const WHOLE = `按这个格式输出，用不到的位置留空，格式外不写任何字：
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

const partOf = (text: string, name: string): string | undefined =>
  new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1]?.trim();

export function readModAssist(
  current: CardModPrompts,
  output: string
): AssistCardModData & { edits: number } {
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
