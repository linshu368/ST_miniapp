import type { z } from 'zod';

/** 运营平台一级菜单分组 ID（网页侧栏与 CLI `config list` 共用）。 */
export type AdminMenuGroupId =
  | 'models'
  | 'dialogue'
  | 'characters'
  | 'monetization'
  | 'growth'
  | 'image'
  | 'client_release';

/** 不是“单个配置一页”的专用页面 ID。 */
export type AdminMenuViewId =
  | 'fallback_config'
  | 'platform_instructions'
  | 'reply_style_options'
  | 'text_postprocess'
  | 'character_elimination'
  | 'vip_strategy'
  | 'invite_program'
  | 'announcements'
  | 'feedback_campaigns'
  | 'image_plaza'
  | 'chat_image';

/**
 * 配置在运营台菜单中的归属：
 * - `{ group, label? }`：作为独立配置页出现在该分组下（不填 label 则用自身中文名）。
 * - `{ group, view }`：归属到某个专用多配置页面（如 VIP 策略、裂变邀请、图片广场）。
 */
export type ManagedConfigMenuPlacement =
  | { readonly group: AdminMenuGroupId; readonly label?: string }
  | { readonly group: AdminMenuGroupId; readonly view: AdminMenuViewId };

export interface ManagedConfigDefinition<
  K extends string = string,
  Kind extends 'json' | 'text' = 'json' | 'text',
> {
  readonly key: K;
  readonly kind: Kind;
  /** 仅 `kind: 'text'` 使用：通用文本编辑器的字数上限提示（与数据库 `max_text_chars` 一致）。 */
  readonly maxTextChars?: number;
  readonly schema: z.ZodTypeAny;
  readonly label: string;
  readonly description: string;
  readonly defaultValue: unknown;
  readonly menu: ManagedConfigMenuPlacement;
}

/**
 * 单点登记一个运营托管配置：
 * `managedConfigKeys`、`TEXT_MANAGED_CONFIG_KEYS`、`configSchemas`、`configMetadata` 与 `ADMIN_MENU_GROUPS`
 * 均由登记列表自动派生；新增配置只需加一条 `defineManagedConfig(...)`。
 */
export function defineManagedConfig<const K extends string, const Kind extends 'json' | 'text'>(
  definition: ManagedConfigDefinition<K, Kind>
): ManagedConfigDefinition<K, Kind> {
  return definition;
}
