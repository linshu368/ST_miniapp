/** 作者写的正则在这里跑：卡死了整个 Worker 会被终止，页面不受影响。 */
export interface DisplayRuleStep {
  pattern: string;
  flags: string;
  replacement: string;
}
export interface DisplayRuleRequest {
  id: number;
  text: string;
  steps: DisplayRuleStep[];
}
export interface DisplayRuleResponse {
  id: number;
  text: string;
}

const MAX_RESULT_CHARS = 2_000_000;

function applyStep(text: string, { pattern, flags, replacement }: DisplayRuleStep): string {
  try {
    const result = text.replace(new RegExp(pattern, flags), replacement);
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
