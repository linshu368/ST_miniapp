/**
 * 作者写的「回复要求与偏好」：每轮进主体模板 {{CARD_REPLY_GUIDE}}（剧情模式之后、回复风格之前）。
 * 玩家不能改文本，只能在工具箱里整段关掉；作者没写就什么都不注入。
 */

export type CardReplyGuideState = 'none' | 'on' | 'off';

export interface CardReplyGuide {
  state: CardReplyGuideState;
  /** 本轮注入的原文；none / off 为空串。 */
  text: string;
}

export function resolveCardReplyGuide(
  authorText: string | null | undefined,
  playerOff: boolean | undefined
): CardReplyGuide {
  const text = authorText?.trim() ?? '';
  if (!text) return { state: 'none', text: '' };
  if (playerOff) return { state: 'off', text: '' };
  return { state: 'on', text };
}
