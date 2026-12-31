import type { AdvancedModelParams } from '../api/advanced-cards';

const KEYS = ['temperature', 'top_p', 'frequency_penalty', 'presence_penalty'] as const;

/** 传给模型的参数：每一项取第一个调过的（本对话 → 玩家全局 → MOD → 作者），都没调过的不传。 */
export function resolveAdvancedModelParams(
  ...layers: AdvancedModelParams[]
): Partial<Record<keyof AdvancedModelParams, number>> {
  const result: Partial<Record<keyof AdvancedModelParams, number>> = {};
  for (const key of KEYS) {
    const value = layers.find((layer) => layer[key] !== null)?.[key];
    if (typeof value === 'number') result[key] = value;
  }
  return result;
}
