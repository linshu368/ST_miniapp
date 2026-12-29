import { createContext, Script } from 'node:vm';
import type { AdvancedRegexRunner, AdvancedRegexTest } from '@miniapp/shared';

/** 单条正则、每轮合计的时限。会卡死的写法到点中断，只跳过这一条。 */
export const REGEX_RULE_TIMEOUT_MS = 50;
export const REGEX_TURN_BUDGET_MS = 200;
/** 替换后允许的最大长度，防止「每个字都换成一大段」撑爆内存 */
const MAX_RESULT_CHARS = 2_000_000;

/** 一批最多几条 */
const TEST_BATCH = 200;
/** 逐条记下结果，卡住被中断时知道停在哪一条 */
const TEST_ALL = new Script(`
  tests = JSON.parse(source);
  results = [];
  for (const { pattern, flags } of tests) {
    let result = 0;
    try { result = new RegExp(pattern, flags).test(text) ? 1 : 0; } catch { result = 2; }
    results.push(result);
  }
`);
const READ_RESULTS = new Script("results.join('')");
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
export function createBoundedRegexRunner(budgetMs = REGEX_TURN_BUDGET_MS): BoundedRegexRunner {
  const sandbox = createContext(Object.create(null) as Record<string, string>);
  // 先声明好，被中断后才读得到已经跑完的那部分
  new Script('var tests = [], results = [];').runInContext(sandbox);
  const skipped = { invalid: 0, timeout: 0 };
  let remainingMs = budgetMs;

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

  /**
   * 一批到点还没跑完，就从停下的那条重新开一批；只有它排在第一个仍然跑不完，才是它自己卡住了。
   * 机器忙的时候整批第一次编译就可能到点，不能因此丢掉正常的条目。
   */
  function testAll(tests: AdvancedRegexTest[], text: string): boolean[] {
    const hits: boolean[] = [];
    while (hits.length < tests.length) {
      if (remainingMs < 1) {
        skipped.timeout += tests.length - hits.length;
        break;
      }
      const batch = tests.slice(hits.length, hits.length + TEST_BATCH);
      const timeoutsBefore = skipped.timeout;
      run(TEST_ALL, { source: JSON.stringify(batch), text }, undefined);
      const results = String(READ_RESULTS.runInContext(sandbox));
      skipped.invalid += [...results].filter((result) => result === '2').length;
      hits.push(...[...results].map((result) => result === '1'));
      if (skipped.timeout === timeoutsBefore) continue;
      if (results) skipped.timeout = timeoutsBefore;
      else hits.push(false);
    }
    return tests.map((_, index) => hits[index] ?? false);
  }

  return {
    skipped,
    testAll,
    // 逐行匹配只用于隐藏显示的原文，服务端用不到
    replace: ({ pattern, flags, replacement }, text) =>
      run(REPLACE, { pattern, flags, text, replacement }, text),
  };
}
