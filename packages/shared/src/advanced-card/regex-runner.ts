/**
 * 作者写的正则由谁来跑：服务端放进带超时的 vm，前端放进 Worker，规则本身只有一份。
 * 执行器自己负责兜底：表达式写错或超时，test 返回 false、replace 返回原文，不抛错。
 */
export interface AdvancedRegexRunner {
  test(pattern: string, flags: string, text: string): boolean;
  replace(pattern: string, flags: string, text: string, replacement: string): string;
}

/** 没有超时保护，只用在本身就能被整个终止的地方（前端 Worker）和测试里。 */
export const directRegexRunner: AdvancedRegexRunner = {
  test(pattern, flags, text) {
    try {
      return new RegExp(pattern, flags).test(text);
    } catch {
      return false;
    }
  },
  replace(pattern, flags, text, replacement) {
    try {
      return text.replace(new RegExp(pattern, flags), replacement);
    } catch {
      return text;
    }
  },
};
