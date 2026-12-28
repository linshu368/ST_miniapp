import { createContext, Script } from 'node:vm';
import type { AdvancedRegexRunner } from '@miniapp/shared';

/** 单条正则、每轮合计的时限。会卡死的写法到点中断，只跳过这一条。 */
export const REGEX_RULE_TIMEOUT_MS = 50;
export const REGEX_TURN_BUDGET_MS = 200;
/** 替换后允许的最大长度，防止「每个字都换成一大段」撑爆内存 */
const MAX_RESULT_CHARS = 2_000_000;

const TEST = new Script('new RegExp(pattern, flags).test(text)');
const REPLACE = new Script(`(() => {
  const regex = new RegExp(pattern, flags);
  if (text.length * replacement.length > ${MAX_RESULT_CHARS}) {
    const hits = regex.global ? (text.match(regex) || []).length : 1;
    if (text.length + hits * replacement.length > ${MAX_RESULT_CHARS}) throw new RangeError('too long');
  }
  return text.replace(regex, replacement);
})()`);

export interface BoundedRegexRunner extends AdvancedRegexRunner {
  /** 因写错、超时或结果过长跳过的次数 */
  readonly skipped: { invalid: number; timeout: number };
}

/**
 * 作者写的正则在独立的 vm 环境里执行：V8 只有这样才能中断一条正在回溯的正则。
 * 只传字符串进去，不给任何宿主对象。每轮用一个新的执行器。
 */
export function createBoundedRegexRunner(): BoundedRegexRunner {
  const sandbox = createContext(Object.create(null) as Record<string, string>);
  const skipped = { invalid: 0, timeout: 0 };
  let remainingMs = REGEX_TURN_BUDGET_MS;

  function run<T>(script: Script, values: Record<string, string>, fallback: T): T {
    if (remainingMs < 1) {
      skipped.timeout += 1;
      return fallback;
    }
    Object.assign(sandbox, values);
    const startedAt = performance.now();
    try {
      return script.runInContext(sandbox, {
        timeout: Math.ceil(Math.min(REGEX_RULE_TIMEOUT_MS, remainingMs)),
      }) as T;
    } catch (error) {
      const timedOut =
        (error as { code?: unknown } | null)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT';
      skipped[timedOut ? 'timeout' : 'invalid'] += 1;
      return fallback;
    } finally {
      remainingMs -= performance.now() - startedAt;
    }
  }

  return {
    skipped,
    test: (pattern, flags, text) => run(TEST, { pattern, flags, text }, false),
    // 逐行匹配只用于隐藏显示的原文，服务端用不到
    replace: ({ pattern, flags, replacement }, text) =>
      run(REPLACE, { pattern, flags, text, replacement }, text),
  };
}
