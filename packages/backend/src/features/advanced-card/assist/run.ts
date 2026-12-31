import {
  ADVANCED_ASSIST_LIMITS,
  ADVANCED_CARD_LIMITS,
  type AdvancedCardContent,
  type AssistAdvancedCardRequest,
} from '@miniapp/shared';
import { callAssist, type AssistReport } from './calls.js';
import {
  applyEdits,
  assertUsable,
  AssistOutputError,
  dropNewLinks,
  hexTokens,
  readWhole,
} from './edits.js';
import { assistMessages } from './prompt.js';

export type AssistResult = { content: string | null; report: AssistReport };

export const assistTooLong = (current: string) =>
  current.length > ADVANCED_ASSIST_LIMITS.currentChars;

function readOutput(request: AssistAdvancedCardRequest, output: string) {
  const { target, current } = request;
  // 作者自己就用十六进制写这组色值的，多半在别处直接引用，换算了反而失效
  const convert = target === 'css' && hexTokens(current) === current;
  const known = [current, request.ask, ...request.earlier].join('\n');
  const rewrite = (added: string) => {
    const text = dropNewLinks(added, known);
    return convert ? hexTokens(text) : text;
  };
  const result = current.trim()
    ? applyEdits(current, output, rewrite)
    : { content: rewrite(readWhole(target, output)), edits: 0 };
  assertUsable(target, current, result.content);
  if (result.content.length > ADVANCED_CARD_LIMITS.textChars)
    throw new AssistOutputError('too_long');
  return result;
}

export async function runCardAssist(
  card: AdvancedCardContent,
  request: AssistAdvancedCardRequest,
  signal: AbortSignal
): Promise<AssistResult> {
  const { result, report } = await callAssist({
    lane: request.target === 'guide' ? 'card_guide' : 'card_look',
    mode: request.current.trim() ? 'edit' : 'whole',
    messages: assistMessages(card, request),
    read: (output) => readOutput(request, output),
    signal,
  });
  return { content: result?.content ?? null, report };
}
