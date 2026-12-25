import {
  ADMIN_MENU_GROUPS,
  CHAT_IMAGE_CONFIG_KEYS,
  configMetadata,
  IMAGE_PLAZA_CONFIG_KEYS,
  INVITE_PROGRAM_CONFIG_KEYS,
  managedConfigKeys,
  PLATFORM_INSTRUCTION_CONFIG_KEYS,
  type ChatImageConfigKey,
  type ImagePlazaConfigKey,
  type InviteProgramConfigKey,
  type ManagedConfigKey,
  type PlatformInstructionConfigKey,
} from '@miniapp/admin-client';
import { VIP_STRATEGY_CONFIG_KEYS, type VipStrategyConfigKey } from '@miniapp/shared';

export type AdminViewKey =
  | 'configs'
  | 'fallback_config'
  | 'invite_program'
  | 'image_plaza'
  | 'chat_image'
  | 'platform_instructions'
  | 'reply_style_options'
  | 'vip_strategy'
  | 'text_postprocess'
  | 'character_elimination'
  | 'announcements'
  | 'feedback_campaigns'
  | 'releases';

export { VIP_STRATEGY_CONFIG_KEYS, type VipStrategyConfigKey };

export {
  CHAT_IMAGE_CONFIG_KEYS,
  IMAGE_PLAZA_CONFIG_KEYS,
  INVITE_PROGRAM_CONFIG_KEYS,
  PLATFORM_INSTRUCTION_CONFIG_KEYS,
  type ImagePlazaConfigKey,
  type InviteProgramConfigKey,
  type PlatformInstructionConfigKey,
};

/** 「裂变邀请管理」的 tab：三个配置加末位固定的「邀请数据」。 */
export type InviteProgramTabKey = InviteProgramConfigKey | 'records';

export function isImagePlazaConfigKey(key: ManagedConfigKey): key is ImagePlazaConfigKey {
  return (IMAGE_PLAZA_CONFIG_KEYS as readonly string[]).includes(key);
}

export function isChatImageConfigKey(key: ManagedConfigKey): key is ChatImageConfigKey {
  return (CHAT_IMAGE_CONFIG_KEYS as readonly string[]).includes(key);
}

export function isPlatformInstructionConfigKey(
  key: ManagedConfigKey
): key is PlatformInstructionConfigKey {
  return (PLATFORM_INSTRUCTION_CONFIG_KEYS as readonly string[]).includes(key);
}

export function isInviteProgramConfigKey(key: ManagedConfigKey): key is InviteProgramConfigKey {
  return (INVITE_PROGRAM_CONFIG_KEYS as readonly string[]).includes(key);
}

export function isVipStrategyConfigKey(key: ManagedConfigKey): key is VipStrategyConfigKey {
  return (VIP_STRATEGY_CONFIG_KEYS as readonly string[]).includes(key);
}

const CONFIG_PREFIX = 'config:';

export function configMenuKey(key: ManagedConfigKey): string {
  return `${CONFIG_PREFIX}${key}`;
}

export function resolveAdminMenuSelection(key: string): {
  view: AdminViewKey;
  configKey?: ManagedConfigKey;
} {
  if (key === 'reply_style_options')
    return { view: 'reply_style_options', configKey: 'reply_style_options' };
  if (key === 'fallback_config') return { view: 'fallback_config', configKey: 'llm_model_catalog' };
  if (key.startsWith(CONFIG_PREFIX)) {
    const configKey = key.slice(CONFIG_PREFIX.length) as ManagedConfigKey;
    if (managedConfigKeys.includes(configKey)) {
      if (configKey === 'reply_style_options') return { view: 'reply_style_options', configKey };
      // invite 三个 config 的编辑入口在「裂变邀请管理」的 tab 里，不再落到通用 configs 视图
      if (isInviteProgramConfigKey(configKey)) return { view: 'invite_program', configKey };
      if (isImagePlazaConfigKey(configKey)) return { view: 'image_plaza', configKey };
      if (isChatImageConfigKey(configKey)) return { view: 'chat_image', configKey };
      if (isPlatformInstructionConfigKey(configKey)) {
        return { view: 'platform_instructions', configKey };
      }
      if (isVipStrategyConfigKey(configKey)) return { view: 'vip_strategy', configKey };
      return { view: 'configs', configKey };
    }
  }
  // 这一页没有单独记页签，固定从参数页签进
  if (key === 'chat_image') return { view: 'chat_image', configKey: CHAT_IMAGE_CONFIG_KEYS[0] };
  if (
    key === 'invite_program' ||
    key === 'image_plaza' ||
    key === 'platform_instructions' ||
    key === 'vip_strategy' ||
    key === 'text_postprocess' ||
    key === 'character_elimination' ||
    key === 'announcements' ||
    key === 'feedback_campaigns' ||
    key === 'releases'
  ) {
    return { view: key };
  }
  return { view: 'configs' };
}

export interface AdminMenuLeaf {
  key: string;
  label: string;
}

export interface AdminMenuGroupNode extends AdminMenuLeaf {
  children: AdminMenuLeaf[];
}

export type AdminMenuNode = AdminMenuLeaf | AdminMenuGroupNode;

function isGroupNode(node: AdminMenuNode): node is AdminMenuGroupNode {
  return 'children' in node;
}

const GROUP_PREFIX = 'group:';

/** 侧栏：按 admin-client 的 ADMIN_MENU_GROUPS 分组（与 CLI 的 config list 同一份），末尾是发布历史。 */
export const ADMIN_MENU: AdminMenuNode[] = [
  ...ADMIN_MENU_GROUPS.map((group) => ({
    key: `${GROUP_PREFIX}${group.id}`,
    label: group.label,
    children: group.items.map((item) =>
      item.kind === 'config'
        ? { key: configMenuKey(item.key), label: item.label ?? configMetadata[item.key].label }
        : { key: item.view, label: item.label }
    ),
  })),
  { key: 'releases', label: '发布历史' },
];

/** 当前选中项所在的分组，用于默认展开。 */
export function menuGroupKeyFor(menuKey: string): string | undefined {
  return ADMIN_MENU.find(
    (node) => isGroupNode(node) && node.children.some((child) => child.key === menuKey)
  )?.key;
}

export function adminMenuLeafKeys(): string[] {
  return ADMIN_MENU.flatMap((node) =>
    isGroupNode(node) ? node.children.map((child) => child.key) : [node.key]
  );
}
