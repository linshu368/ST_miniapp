/** 一步替换：正则已经是 JS 写法。 */
export interface AdvancedRuleStep {
  pattern: string;
  flags: string;
  replacement: string;
  /** 一行一行地匹配，不跨行 */
  perLine?: boolean;
}

export interface AdvancedRegexTest {
  pattern: string;
  flags: string;
}

/**
 * 作者写的正则由谁来跑：服务端放进带超时的 vm，前端放进 Worker，规则本身只有一份。
 * 执行器自己负责兜底：表达式写错或超时，testAll 那一条是 false、replace 返回原文，不抛错。
 */
export interface AdvancedRegexRunner {
  /** 一段文字上试一批正则，逐条返回有没有匹配到 */
  testAll(tests: AdvancedRegexTest[], text: string): boolean[];
  replace(step: AdvancedRuleStep, text: string): string;
}

/** 没有超时保护，只用在本身就能被整个终止的地方（前端 Worker）和测试里。 */
export const directRegexRunner: AdvancedRegexRunner = {
  testAll: (tests, text) =>
    tests.map(({ pattern, flags }) => {
      try {
        return new RegExp(pattern, flags).test(text);
      } catch {
        return false;
      }
    }),
  replace({ pattern, flags, replacement, perLine }, text) {
    try {
      const regex = new RegExp(pattern, flags);
      const apply = (part: string) => part.replace(regex, replacement);
      return perLine ? text.split('\n').map(apply).join('\n') : apply(text);
    } catch {
      return text;
    }
  },
};
