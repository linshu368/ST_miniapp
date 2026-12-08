import { z } from 'zod';

export const LlmModelProviderSchema = z.enum([
  'openrouter',
  'venice',
  'surplus',
  'packy',
  'onexmodel',
  'apipaths',
]);
export type LlmModelProvider = z.infer<typeof LlmModelProviderSchema>;

export const LLM_MODEL_PROVIDER_LABELS: Record<LlmModelProvider, string> = {
  openrouter: 'OpenRouter',
  venice: 'Venice',
  surplus: 'Surplus Intelligence',
  packy: 'PackyAPI',
  onexmodel: 'OneXModel',
  apipaths: 'apipaths',
};

export interface LlmProviderCapability {
  id: LlmModelProvider;
  label: string;
  defaultBaseUrl: string;
  apiKeyEnv: string;
  baseUrlEnv?: string;
  chatCompletionsPath: '/chat/completions';
  modelsPath: '/models';
  supportsOpenRouterProviderRouting: boolean;
  supportsOpenRouterGenerationMetadata: boolean;
  promptCachingMode: 'openrouter_anthropic_cache_control' | 'venice_prompt_cache_key' | 'none';
}

export const LLM_PROVIDER_CAPABILITIES: Record<LlmModelProvider, LlmProviderCapability> = {
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    apiKeyEnv: 'LLM_API_KEY',
    baseUrlEnv: 'LLM_UPSTREAM_URL',
    chatCompletionsPath: '/chat/completions',
    modelsPath: '/models',
    supportsOpenRouterProviderRouting: true,
    supportsOpenRouterGenerationMetadata: true,
    promptCachingMode: 'openrouter_anthropic_cache_control',
  },
  venice: {
    id: 'venice',
    label: 'Venice',
    defaultBaseUrl: 'https://api.venice.ai/api/v1',
    apiKeyEnv: 'VENICE_API_KEY',
    baseUrlEnv: 'VENICE_API_BASE_URL',
    chatCompletionsPath: '/chat/completions',
    modelsPath: '/models',
    supportsOpenRouterProviderRouting: false,
    supportsOpenRouterGenerationMetadata: false,
    promptCachingMode: 'venice_prompt_cache_key',
  },
  surplus: {
    id: 'surplus',
    label: 'Surplus Intelligence',
    defaultBaseUrl: 'https://api.surplusintelligence.ai/v1',
    apiKeyEnv: 'SURPLUS_API_KEY',
    baseUrlEnv: 'SURPLUS_API_BASE_URL',
    chatCompletionsPath: '/chat/completions',
    modelsPath: '/models',
    supportsOpenRouterProviderRouting: false,
    supportsOpenRouterGenerationMetadata: false,
    promptCachingMode: 'none',
  },
  packy: {
    id: 'packy',
    label: 'PackyAPI',
    defaultBaseUrl: 'https://www.packyapi.ai/v1',
    apiKeyEnv: 'PACKY_API_KEY',
    baseUrlEnv: 'PACKY_API_BASE_URL',
    chatCompletionsPath: '/chat/completions',
    modelsPath: '/models',
    supportsOpenRouterProviderRouting: false,
    supportsOpenRouterGenerationMetadata: false,
    promptCachingMode: 'none',
  },
  onexmodel: {
    id: 'onexmodel',
    label: 'OneXModel',
    defaultBaseUrl: 'https://api.1xm.ai/v1',
    apiKeyEnv: 'ONEXM_API_KEY',
    baseUrlEnv: 'ONEXM_API_BASE_URL',
    chatCompletionsPath: '/chat/completions',
    modelsPath: '/models',
    supportsOpenRouterProviderRouting: false,
    supportsOpenRouterGenerationMetadata: false,
    promptCachingMode: 'none',
  },
  apipaths: {
    id: 'apipaths',
    label: 'apipaths',
    defaultBaseUrl: 'https://apipaths.com/v1',
    apiKeyEnv: 'APIPATHS_API_KEY',
    baseUrlEnv: 'APIPATHS_API_BASE_URL',
    chatCompletionsPath: '/chat/completions',
    modelsPath: '/models',
    supportsOpenRouterProviderRouting: false,
    supportsOpenRouterGenerationMetadata: false,
    promptCachingMode: 'none',
  },
};

/**
 * 同一供应商的第二把推理 key。目录里只存槽位名（不存密钥、不存变量名）；
 * 密钥放在环境变量 `<apiKeyEnv>_2`，例如 APIPATHS_API_KEY_2。仅中转类供应商（packy / onexmodel / apipaths）可用。
 */
export const LlmKeySlotSchema = z.enum(['default', 'secondary']);
export type LlmKeySlot = z.infer<typeof LlmKeySlotSchema>;

export function llmProviderKeyEnv(
  provider: LlmModelProvider,
  slot: LlmKeySlot = 'default'
): string {
  const base = LLM_PROVIDER_CAPABILITIES[provider].apiKeyEnv;
  return slot === 'secondary' ? `${base}_2` : base;
}

/**
 * 多 key 随机分桶：同一个模型每轮从几把 key 里等概率抽一把，用来同时段对照同一中转平台不同分组（渠道）的表现。
 * 分桶优先于固定槽位；都没配就是 undefined（= default）。按轮抽、不按用户粘住：对照的是渠道可用性。
 */
export function pickKeySlot(
  model: { key_slot?: LlmKeySlot; key_slot_buckets?: readonly LlmKeySlot[] },
  random: () => number = Math.random
): LlmKeySlot | undefined {
  const buckets = model.key_slot_buckets;
  if (!buckets?.length) return model.key_slot;
  return buckets[Math.min(buckets.length - 1, Math.floor(random() * buckets.length))];
}

export const LLM_MODEL_PROVIDERS = Object.keys(LLM_PROVIDER_CAPABILITIES) as LlmModelProvider[];
