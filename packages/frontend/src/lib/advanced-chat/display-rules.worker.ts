import type { AdvancedRuleStep } from '@miniapp/shared';

/** 作者写的正则在这里跑：卡死了整个 Worker 会被终止，页面不受影响。 */
export interface DisplayRuleRequest {
  id: number;
  text: string;
  steps: AdvancedRuleStep[];
}
export interface DisplayRuleResponse {
  id: number;
  text: string;
}

const MAX_RESULT_CHARS = 2_000_000;

function applyStep(
  text: string,
  { pattern, flags, replacement, perLine }: AdvancedRuleStep
): string {
  try {
    const regex = new RegExp(pattern, flags);
    const apply = (part: string) => part.replace(regex, replacement);
    const result = perLine ? text.split('\n').map(apply).join('\n') : apply(text);
    return result.length > MAX_RESULT_CHARS ? text : result;
  } catch {
    return text;
  }
}

self.onmessage = (event: MessageEvent<DisplayRuleRequest>) => {
  const { id, text, steps } = event.data;
  const response: DisplayRuleResponse = { id, text: steps.reduce(applyStep, text) };
  self.postMessage(response);
};
