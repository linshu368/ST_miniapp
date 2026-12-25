import {
  MANAGED_CONFIG_DEFINITIONS,
  type AdminMenuGroupId,
  type AdminMenuViewId,
  type ManagedConfigKey,
} from './configSchemas';

export type { AdminMenuGroupId, AdminMenuViewId };

/**
 * 运营平台菜单分组。网页侧栏和 CLI 的 `config list` 共用这一份，保证两边说的“在哪一组”一致。
 * 单配置入口与多配置视图的 `configKeys` 均由 `MANAGED_CONFIG_DEFINITIONS` 单点派生。
 */

export const INVITE_PROGRAM_CONFIG_KEYS = [
  'miniapp_invite_reward_rules',
  'miniapp_invite_center_config',
  'miniapp_invite_entry_enabled',
] as const satisfies readonly ManagedConfigKey[];
export type InviteProgramConfigKey = (typeof INVITE_PROGRAM_CONFIG_KEYS)[number];

export const IMAGE_PLAZA_CONFIG_KEYS = [
  'image_plaza_model_catalog',
  'image_plaza_video_model_catalog',
  'image_plaza_share_tip',
  'image_plaza_tags',
] as const satisfies readonly ManagedConfigKey[];
export type ImagePlazaConfigKey = (typeof IMAGE_PLAZA_CONFIG_KEYS)[number];

/** 聊天页回复下面的图片按钮：参数与三份提示词放一页，各自发布。 */
export const CHAT_IMAGE_CONFIG_KEYS = [
  'chat_image_config',
  'chat_image_writer_prompt',
  'chat_image_redraw_prompt',
  'chat_image_gate_prompt',
] as const satisfies readonly ManagedConfigKey[];
export type ChatImageConfigKey = (typeof CHAT_IMAGE_CONFIG_KEYS)[number];

/** One workspace, independently versioned managed-config keys. */
export const PLATFORM_INSTRUCTION_CONFIG_KEYS = [
  'choice_rules',
  'system_instructions',
] as const satisfies readonly ManagedConfigKey[];
export type PlatformInstructionConfigKey = (typeof PLATFORM_INSTRUCTION_CONFIG_KEYS)[number];

export type AdminMenuItem =
  /** 通用配置页：一个 key 一页，名称默认取配置注册表的中文名。 */
  | { kind: 'config'; key: ManagedConfigKey; label?: string }
  /** 专用页面：configKeys 是该页面会发布的 managed config（可为空，如角色卡、公告）。 */
  | {
      kind: 'view';
      view: AdminMenuViewId;
      label: string;
      configKeys: readonly ManagedConfigKey[];
    };

export interface AdminMenuGroup {
  id: AdminMenuGroupId;
  label: string;
  items: readonly AdminMenuItem[];
}

const MENU_GROUP_HEADERS: ReadonlyArray<{ id: AdminMenuGroupId; label: string }> = [
  { id: 'models', label: '模型与计费' },
  { id: 'dialogue', label: '对话与回复' },
  { id: 'characters', label: '角色与大厅' },
  { id: 'monetization', label: '充值与会员' },
  { id: 'growth', label: '用户增长' },
  { id: 'image', label: '图片' },
  { id: 'client_release', label: '客户端发布' },
];

const DEDICATED_VIEW_LABELS: Record<AdminMenuViewId, string> = {
  fallback_config: '兜底配置',
  platform_instructions: '主体与模块规则',
  reply_style_options: '回复风格',
  text_postprocess: '回复富文本规则',
  character_elimination: '角色卡质量淘汰',
  vip_strategy: 'VIP 策略',
  invite_program: '裂变邀请管理',
  announcements: '公告管理',
  feedback_campaigns: '反馈收集',
  image_plaza: '图片广场',
  chat_image: '对话生图',
};

/** 不独占新 key、或无 managed config 的独立页面在分组内的锚点位置。 */
const ANCHORED_VIEWS: ReadonlyArray<{
  group: AdminMenuGroupId;
  afterKey?: ManagedConfigKey;
  item: Extract<AdminMenuItem, { kind: 'view' }>;
}> = [
  {
    group: 'models',
    afterKey: 'llm_model_catalog',
    item: {
      kind: 'view',
      view: 'fallback_config',
      label: DEDICATED_VIEW_LABELS.fallback_config,
      configKeys: ['llm_model_catalog'],
    },
  },
  {
    group: 'dialogue',
    afterKey: 'pref_word_count_tiers',
    item: {
      kind: 'view',
      view: 'text_postprocess',
      label: DEDICATED_VIEW_LABELS.text_postprocess,
      configKeys: [],
    },
  },
  {
    group: 'characters',
    afterKey: 'lobby_ranking_params',
    item: {
      kind: 'view',
      view: 'character_elimination',
      label: DEDICATED_VIEW_LABELS.character_elimination,
      configKeys: [],
    },
  },
  {
    group: 'growth',
    item: {
      kind: 'view',
      view: 'announcements',
      label: DEDICATED_VIEW_LABELS.announcements,
      configKeys: [],
    },
  },
  {
    group: 'growth',
    item: {
      kind: 'view',
      view: 'feedback_campaigns',
      label: DEDICATED_VIEW_LABELS.feedback_campaigns,
      configKeys: [],
    },
  },
];

function buildAdminMenuGroups(): readonly AdminMenuGroup[] {
  const keysByView = new Map<AdminMenuViewId, ManagedConfigKey[]>();
  for (const def of MANAGED_CONFIG_DEFINITIONS) {
    if ('view' in def.menu) {
      const list = keysByView.get(def.menu.view) ?? [];
      list.push(def.key);
      keysByView.set(def.menu.view, list);
    }
  }

  return MENU_GROUP_HEADERS.map(({ id, label }) => {
    const items: AdminMenuItem[] = [];
    const emittedViews = new Set<AdminMenuViewId>();

    for (const def of MANAGED_CONFIG_DEFINITIONS) {
      if (def.menu.group !== id) continue;

      if ('view' in def.menu) {
        if (!emittedViews.has(def.menu.view)) {
          emittedViews.add(def.menu.view);
          items.push({
            kind: 'view',
            view: def.menu.view,
            label: DEDICATED_VIEW_LABELS[def.menu.view],
            configKeys: keysByView.get(def.menu.view) ?? [],
          });
        }
      } else {
        items.push(
          def.menu.label !== undefined
            ? { kind: 'config', key: def.key, label: def.menu.label }
            : { kind: 'config', key: def.key }
        );
      }

      for (const anchored of ANCHORED_VIEWS) {
        if (anchored.group === id && anchored.afterKey === def.key) {
          items.push(anchored.item);
        }
      }
    }

    for (const anchored of ANCHORED_VIEWS) {
      if (anchored.group === id && anchored.afterKey === undefined) {
        items.push(anchored.item);
      }
    }

    return { id, label, items };
  });
}

export const ADMIN_MENU_GROUPS: readonly AdminMenuGroup[] = buildAdminMenuGroups();

export interface ConfigMenuLocation {
  groupId: string;
  groupLabel: string;
  /** 菜单里的入口名，如“VIP 策略”“兜底配置”。 */
  entryLabel: string | null;
}

/** 某个 managed config 在菜单里的位置；同一 key 出现在多个入口时取第一个。没有入口时返回 null。 */
export function findConfigMenuLocation(
  key: ManagedConfigKey,
  configLabel: (key: ManagedConfigKey) => string
): ConfigMenuLocation | null {
  for (const group of ADMIN_MENU_GROUPS) {
    for (const item of group.items) {
      if (item.kind === 'config' && item.key === key) {
        return {
          groupId: group.id,
          groupLabel: group.label,
          entryLabel: item.label ?? configLabel(key),
        };
      }
      if (item.kind === 'view' && item.configKeys.includes(key)) {
        return { groupId: group.id, groupLabel: group.label, entryLabel: item.label };
      }
    }
  }
  return null;
}
