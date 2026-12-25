export type CharacterPolishTarget = 'opening' | 'background';

export type CharacterPolishSession = {
  target: CharacterPolishTarget;
  original: string;
  result: string;
  state: 'loading' | 'ready' | 'stopped' | 'error';
  error: string;
  /** 首发模型的思考摘要：只在本页显示，不进润色结果，也不存进本地草稿 */
  thinking?: string;
};

export type CharacterPolishCandidates = Partial<
  Record<CharacterPolishTarget, CharacterPolishSession>
>;

/** 连续润色（含"再润色一次"）达到这个次数且没手动改过内容，下一次就要先改内容。 */
export const POLISH_REPEAT_LIMIT = 3;
export const POLISH_REPEAT_MESSAGE = '需要先动手改几处，再继续使用润色哦';

/**
 * known：上一次润色时（或采用/恢复润色结果后）的内容，视为"还没被用户手动改过"；
 * 当前内容与它不一致，说明用户手动改过，连续次数从头算。
 */
export type PolishRepeatEntry = { count: number; known: string };
export type PolishRepeatGuard = Partial<Record<CharacterPolishTarget, PolishRepeatEntry>>;

export function registerPolishAttempt(
  prev: PolishRepeatEntry | undefined,
  text: string
): { blocked: true } | { blocked: false; entry: PolishRepeatEntry } {
  const count = prev && prev.known === text ? prev.count : 0;
  if (count >= POLISH_REPEAT_LIMIT) return { blocked: true };
  return { blocked: false, entry: { count: count + 1, known: text } };
}

/** Restoring text never restarts a provider request or treats an interrupted stream as complete. */
export function parseCharacterPolishCandidates(value: unknown): CharacterPolishCandidates {
  const candidates: CharacterPolishCandidates = {};
  if (!value || typeof value !== 'object') return candidates;
  const source = value as Record<string, unknown>;
  for (const target of ['opening', 'background'] as const) {
    const candidate = source[target];
    if (!candidate || typeof candidate !== 'object') continue;
    const record = candidate as Record<string, unknown>;
    if (
      record.target !== target ||
      typeof record.original !== 'string' ||
      typeof record.result !== 'string' ||
      !record.result.trim() ||
      (record.state !== 'loading' &&
        record.state !== 'ready' &&
        record.state !== 'stopped' &&
        record.state !== 'error')
    )
      continue;
    candidates[target] = {
      target,
      original: record.original,
      result: record.result,
      state: record.state === 'loading' ? 'error' : record.state,
      error:
        record.state === 'loading'
          ? '上次润色已中断，已有内容已保留，可以采用或重新尝试。'
          : typeof record.error === 'string'
            ? record.error
            : '',
    };
  }
  return candidates;
}
