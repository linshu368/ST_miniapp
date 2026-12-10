/**
 * 运营托管配置 bio_link_config（形状见 shared BioLinkConfigSchema）。
 * 缺失或不合法按功能关闭处理：迁移不写默认值，运营发布配置后才开放。
 */
import { BIO_LINK_CONFIG_KEY, BioLinkConfigSchema, type BioLinkConfig } from '@miniapp/shared';
import { fetchRuntimeConfigEntry } from '../../platform/runtime-config.js';

export async function readBioLinkConfig(): Promise<BioLinkConfig | null> {
  const entry = await fetchRuntimeConfigEntry(BIO_LINK_CONFIG_KEY);
  const parsed = BioLinkConfigSchema.safeParse(entry?.value);
  return parsed.success && parsed.data.enabled ? parsed.data : null;
}

/** 拉新送畅聊天数（3 轮那条），话术与弹窗用；规则停用或还是旧形状时为 0。 */
export async function readInviteFreeChatDays(): Promise<number> {
  const entry = await fetchRuntimeConfigEntry('miniapp_invite_reward_rules');
  const list = (entry?.value as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(list)) return 0;
  const rule = list.find(
    (item): item is { enabled?: unknown; free_chat_days?: unknown } =>
      typeof item === 'object' &&
      item !== null &&
      (item as { rule_key?: unknown }).rule_key === 'invitee_chat_rounds'
  );
  const days = rule?.free_chat_days;
  return rule?.enabled === true && typeof days === 'number' && Number.isInteger(days) ? days : 0;
}
