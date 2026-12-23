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

export function previousImage(drawn: DrawnImageRow[]): PreviousImage | null {
  const last = drawn.at(-1);
  const rating = RatingSchema.safeParse(last?.rating);
  if (!last?.prompt || !rating.success) return null;
  return {
    tags: promptTags(last.prompt, rating.data),
    rating: rating.data,
    seed: last.seed,
    edits: drawn.flatMap((row) => row.custom_text ?? []),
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
    previous: previousImage(drawn),
  };
}
