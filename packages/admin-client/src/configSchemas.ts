import { LlmPricingConfigSchema } from '@miniapp/shared';
import type { z } from 'zod';
import { CHARACTERS_MONETIZATION_GROWTH_CONFIGS } from './managedConfigs.charactersAndGrowth';
import { IMAGE_CONFIGS } from './managedConfigs.image';
import { MODELS_AND_DIALOGUE_CONFIGS } from './managedConfigs.modelsAndDialogue';

export {
  DEFAULT_BIO_LINK_CONFIG,
  DEFAULT_INVITE_CENTER_CONFIG,
  DEFAULT_INVITE_REWARD_RULES,
  DEFAULT_SYSTEM_INSTRUCTIONS,
} from './configDefaults';
export {
  EditableImagePlazaTagConfigSchema,
  EditableModelCatalogSchema,
  EditableReplyStyleOptionsConfigSchema,
  INVITE_REWARD_EDITABLE_RULE_KEYS,
  INVITE_RULE_KEY_LABELS,
  InviteCenterConfigSchema,
  InviteEntryEnabledSchema,
  InviteRewardRuleSchema,
  InviteRewardRulesSchema,
  SystemInstructionsSchema,
  type InviteCenterConfig,
  type InviteRewardRulesConfig,
} from './configValidationSchemas';
export {
  defineManagedConfig,
  type AdminMenuGroupId,
  type AdminMenuViewId,
  type ManagedConfigDefinition,
  type ManagedConfigMenuPlacement,
} from './managedConfigTypes';
export {
  getDefaultVideoPlazaModelOptions,
  normalizeVideoPlazaCatalogOptions,
} from './videoPlazaConfig';
export { LlmPricingConfigSchema };

/**
 * 全部运营托管配置的单点登记表。
 * 新增一个运营配置 key：在对应业务分组文件里补一条 `defineManagedConfig(...)`，
 * 下方的 key 列表、文本 key 名单、schema 字典、元数据与 `menu.ts` 的侧栏分组会自动派生。
 */
export const MANAGED_CONFIG_DEFINITIONS = [
  ...MODELS_AND_DIALOGUE_CONFIGS,
  ...CHARACTERS_MONETIZATION_GROWTH_CONFIGS,
  ...IMAGE_CONFIGS,
] as const;

export type ManagedConfigEntry = (typeof MANAGED_CONFIG_DEFINITIONS)[number];
export type ManagedConfigKey = ManagedConfigEntry['key'];
export type TextManagedConfigKey = Extract<ManagedConfigEntry, { readonly kind: 'text' }>['key'];

export interface ManagedConfigMetadataItem {
  readonly label: string;
  readonly description: string;
  readonly defaultValue: unknown;
  readonly kind: 'json' | 'text';
  readonly maxTextChars?: number;
}

export const managedConfigKeys: readonly ManagedConfigKey[] = MANAGED_CONFIG_DEFINITIONS.map(
  (entry) => entry.key
);

/** 存 runtime_config.text_value 的 managed key；草稿 value 为 null */
export const TEXT_MANAGED_CONFIG_KEYS: readonly TextManagedConfigKey[] =
  MANAGED_CONFIG_DEFINITIONS.filter(
    (entry): entry is Extract<ManagedConfigEntry, { readonly kind: 'text' }> =>
      entry.kind === 'text'
  ).map((entry) => entry.key);

const textManagedConfigKeySet: ReadonlySet<string> = new Set(TEXT_MANAGED_CONFIG_KEYS);

export function isTextManagedConfig(key: ManagedConfigKey): key is TextManagedConfigKey {
  return textManagedConfigKeySet.has(key);
}

export const configSchemas = Object.fromEntries(
  MANAGED_CONFIG_DEFINITIONS.map((entry) => [entry.key, entry.schema])
) as Record<ManagedConfigKey, z.ZodTypeAny>;

export const configMetadata = Object.fromEntries(
  MANAGED_CONFIG_DEFINITIONS.map((entry) => [
    entry.key,
    {
      label: entry.label,
      description: entry.description,
      defaultValue: entry.defaultValue,
      kind: entry.kind,
      ...(entry.maxTextChars !== undefined ? { maxTextChars: entry.maxTextChars } : {}),
    } satisfies ManagedConfigMetadataItem,
  ])
) as Record<ManagedConfigKey, ManagedConfigMetadataItem>;

export function parseManagedConfig(key: ManagedConfigKey, value: unknown): unknown {
  return configSchemas[key].parse(value);
}

export function resolveManagedWorkingValue(input: {
  key: ManagedConfigKey;
  draft: { value: unknown; text_value: string | null } | null | undefined;
  config: { value: unknown; text_value: string | null } | null | undefined;
}): unknown {
  const fallback = configMetadata[input.key].defaultValue;
  if (isTextManagedConfig(input.key)) {
    return input.draft?.text_value ?? input.config?.text_value ?? fallback;
  }
  return structuredClone(input.draft?.value ?? input.config?.value ?? fallback);
}
