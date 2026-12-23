/** 把一条回复画出来要读的材料凑齐：角色卡、玩家设定、前几轮、这条回复、已经画过的图。 */
import { replaceUserPlaceholder } from '@miniapp/shared';
import {
  ChatReplyImageRepository,
  type DrawnImageRow,
} from '../../infrastructure/repositories/ChatReplyImageRepository.js';
import { UserPersonaRepository } from '../../infrastructure/repositories/UserPersonaRepository.js';
import { replyBody } from '../story-memory/text.js';
import { promptTags, RatingSchema } from './assemble.js';
import type { ChatImageScene, PreviousImage } from './prompts.js';

const HISTORY_TURNS = 5;

/** 去掉选项、状态栏这些尾巴和残留的 HTML 标签，只留剧情正文 */
export const storyText = (reply: string) =>
  replyBody(reply)
    .replace(/<[^>]{1,200}>/g, '')
    .trim();

const asPlayer = (value: string) => replaceUserPlaceholder(value.trim(), '玩家');

/**
 * 自建卡的 system_prompt 是「## 预设 …… ## 背景 ……」（composeCharacterSystemPrompt）：人物写在背景里，
 * 预设多半是文风。背景单独拿出来排在前面，免得被长预设挤到截断线外。没有这个标题的卡整段都算设定。
 */
export function splitCardSettings(systemPrompt: string): { background: string; presets: string } {
  const heading = /(?:^|\n\n)## 背景\n\n/.exec(systemPrompt);
  if (!heading) return { background: systemPrompt, presets: '' };
  return {
    background: systemPrompt.slice(heading.index + heading[0].length),
    presets: systemPrompt.slice(0, heading.index),
  };
}

/** 沿着「从哪张改来的」往回走，只收这一支上写过的要求；别的分支改的东西不在这张图里。 */
function editsAlong(drawn: DrawnImageRow[], from: number): string[] {
  const edits: string[] = [];
  let at = from;
  for (let row = drawn[at]; row; row = drawn[at]) {
    if (row.custom_text) edits.unshift(row.custom_text);
    const baseId = row.base_image_id;
    const base = baseId ? drawn.findIndex((item) => item.id === baseId) : at - 1;
    // 只会从更早的图改来；万一数据不对也不会绕圈
    at = base < at ? base : -1;
  }
  return edits;
}

/** 玩家挑的那张；没挑就是最新一张。 */
export function previousImage(
  drawn: DrawnImageRow[],
  baseImageId: string | null
): PreviousImage | null {
  const at = baseImageId ? drawn.findIndex((row) => row.id === baseImageId) : drawn.length - 1;
  const base = drawn[at];
  const rating = RatingSchema.safeParse(base?.rating);
  if (!base?.prompt || !rating.success) return null;
  return {
    tags: promptTags(base.prompt, rating.data),
    rating: rating.data,
    seed: base.seed,
    edits: editsAlong(drawn, at),
  };
}

export async function loadChatImageScene(input: {
  userId: string;
  sessionId: string;
  messageId: string;
  characterId: string;
  turnIndex: number;
  userInput: string;
  reply: string;
  customText: string | null;
  baseImageId: string | null;
}): Promise<ChatImageScene> {
  const repo = new ChatReplyImageRepository();
  const [card, settings, history, drawn] = await Promise.all([
    repo.readCard(input),
    new UserPersonaRepository().readPromptSettings(input.userId, input.characterId),
    repo.readTurnsBefore(input.sessionId, input.turnIndex, HISTORY_TURNS),
    repo.readDrawn(input.messageId),
  ]);
  const settingsText = splitCardSettings(card.systemPrompt);
  const sections = [
    ['设定', card.description],
    ['性格', card.personality],
    ['场景', card.scenario],
    ['人设与文风', card.personaAndStyle],
    ['背景', settingsText.background],
  ] as const;
  return {
    characterName: card.name,
    card: asPlayer(
      sections.flatMap(([label, value]) => (value ? [`${label}：${value}`] : [])).join('\n')
    ),
    presets: asPlayer(settingsText.presets),
    opening: asPlayer(card.firstMes),
    notes: asPlayer(settings.notes),
    persona: asPlayer(settings.personaDescription),
    history: history.map((turn) => ({
      user: asPlayer(turn.user),
      reply: asPlayer(storyText(turn.reply)),
    })),
    user: asPlayer(input.userInput),
    reply: asPlayer(storyText(input.reply)),
    customText: input.customText,
    previous: previousImage(drawn, input.baseImageId),
  };
}
