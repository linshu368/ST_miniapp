/**
 * 模型目录里「用中转平台哪把 key」的两个字段的校验：固定槽位 key_slot 与随机分桶 key_slot_buckets。
 * 付费档模型和畅聊板块模型共用。
 */
import { z } from 'zod';
import { LlmKeySlotSchema, type LlmKeySlot, type LlmModelProvider } from './model-providers.js';
import { isRelayProvider } from './relay-providers.js';

/** 分桶的 key：每个槽位最多出现一次 */
export const KeySlotBucketsSchema = z
  .array(LlmKeySlotSchema)
  .min(2)
  .refine((slots) => new Set(slots).size === slots.length, '分桶里的 key 不能重复')
  .optional();

const RELAY_ONLY_KEY_MESSAGE = '只有中转类供应商（packy / onexmodel / apipaths）支持第二把 key';

/** 第二把 key 与分桶只对中转类供应商有意义；固定槽位和分桶二选一，避免看不出这一轮到底用哪把 */
export function keySlotIssues(model: {
  provider: LlmModelProvider;
  key_slot?: LlmKeySlot;
  key_slot_buckets?: LlmKeySlot[];
}): Array<{ field: 'key_slot' | 'key_slot_buckets'; message: string }> {
  const issues: Array<{ field: 'key_slot' | 'key_slot_buckets'; message: string }> = [];
  const relay = isRelayProvider(model.provider);
  if (model.key_slot === 'secondary' && !relay)
    issues.push({ field: 'key_slot', message: RELAY_ONLY_KEY_MESSAGE });
  if (model.key_slot_buckets && !relay)
    issues.push({ field: 'key_slot_buckets', message: RELAY_ONLY_KEY_MESSAGE });
  if (model.key_slot_buckets && model.key_slot)
    issues.push({ field: 'key_slot_buckets', message: '固定 key 和分桶只能设一个' });
  return issues;
}
