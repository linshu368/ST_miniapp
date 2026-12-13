'use client';

import { create } from 'zustand';
import {
  CreatorTestPreferencesSchema,
  type CreatorTestPreferences,
  type GetGenerationConfigData,
  type PatchGenerationConfigRequest,
  type UserGenerationConfig,
} from '@miniapp/shared';

/**
 * 角色卡试聊里的「自定义」：只记和平时不一样的项，本机保存、按账号分开，所有试聊共用一份。
 * 平时的设置（账号里那份）一个字都不改；每轮发送时把这份差异随请求带给后端。
 */
const STORAGE_PREFIX = 'st_miniapp_creator_test_prefs:';

function read(scope: string): CreatorTestPreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + scope);
    const parsed = CreatorTestPreferencesSchema.safeParse(raw ? JSON.parse(raw) : {});
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

function write(scope: string, prefs: CreatorTestPreferences): void {
  try {
    if (Object.keys(prefs).length === 0) window.localStorage.removeItem(STORAGE_PREFIX + scope);
    else window.localStorage.setItem(STORAGE_PREFIX + scope, JSON.stringify(prefs));
  } catch {
    // 隐私模式存不下：这次打开期间仍然生效，只是下次回来按平时
  }
}

type SimpleKey = Exclude<
  keyof PatchGenerationConfigRequest,
  'pref_reply_styles' | 'pref_story_name' | 'pref_narrative_person'
>;
const SIMPLE_KEYS: SimpleKey[] = [
  'pref_word_count',
  'pref_show_options',
  'pref_show_status',
  'pref_show_memory',
  'pref_drive_mode',
  'pref_custom_instructions',
];

/** 去掉和平时一样的项：改回去就等于没改，「恢复成平时的」也随之消失。 */
export function pruneCreatorTestPreferences(
  prefs: CreatorTestPreferences,
  base: UserGenerationConfig | undefined
): CreatorTestPreferences {
  if (!base) return prefs;
  const next: CreatorTestPreferences = { ...prefs };
  for (const key of SIMPLE_KEYS) {
    if (key in next && Object.is(next[key], base[key])) delete next[key];
  }
  if (
    'pref_narrative_person' in next &&
    next.pref_narrative_person === (base.pref_narrative_person ?? null)
  )
    delete next.pref_narrative_person;
  if (
    'pref_story_name' in next &&
    (next.pref_story_name || null) === (base.pref_story_name || null)
  )
    delete next.pref_story_name;
  if (next.pref_reply_styles) {
    const styles = Object.fromEntries(
      Object.entries(next.pref_reply_styles).filter(
        ([id, on]) => on !== (base.pref_reply_styles?.[id] === true)
      )
    );
    if (Object.keys(styles).length > 0) next.pref_reply_styles = styles;
    else delete next.pref_reply_styles;
  }
  if (next.custom_reply_style_enabled) {
    const known = new Map(
      (base.custom_reply_styles ?? []).map((style) => [style.id, style.enabled])
    );
    const custom = Object.fromEntries(
      Object.entries(next.custom_reply_style_enabled).filter(
        ([id, on]) => known.has(id) && known.get(id) !== on
      )
    );
    if (Object.keys(custom).length > 0) next.custom_reply_style_enabled = custom;
    else delete next.custom_reply_style_enabled;
  }
  return next;
}

/** 显示用：平时的配置叠上试聊这份。 */
export function applyCreatorTestPreferences(
  data: GetGenerationConfigData,
  prefs: CreatorTestPreferences
): GetGenerationConfigData {
  const { pref_reply_styles: styles, custom_reply_style_enabled: custom, ...fields } = prefs;
  return {
    ...data,
    config: {
      ...data.config,
      ...fields,
      ...(styles ? { pref_reply_styles: { ...data.config.pref_reply_styles, ...styles } } : {}),
      ...(custom && data.config.custom_reply_styles
        ? {
            custom_reply_styles: data.config.custom_reply_styles.map((style) =>
              style.id in custom ? { ...style, enabled: custom[style.id] === true } : style
            ),
          }
        : {}),
    },
  };
}

interface CreatorTestPreferencesState {
  scope: string | null;
  prefs: CreatorTestPreferences;
  hydrate: (scope: string) => void;
  save: (request: PatchGenerationConfigRequest, base: UserGenerationConfig | undefined) => void;
  setCustomStyleEnabled: (
    id: string,
    enabled: boolean,
    base: UserGenerationConfig | undefined
  ) => void;
  reset: () => void;
}

export const useCreatorTestPreferencesStore = create<CreatorTestPreferencesState>((set, get) => {
  const commit = (candidate: CreatorTestPreferences, base: UserGenerationConfig | undefined) => {
    const { scope } = get();
    const parsed = CreatorTestPreferencesSchema.safeParse(
      pruneCreatorTestPreferences(candidate, base)
    );
    if (!scope || !parsed.success) return;
    write(scope, parsed.data);
    set({ prefs: parsed.data });
  };
  return {
    scope: null,
    prefs: {},
    hydrate: (scope) => {
      if (get().scope === scope) return;
      set({ scope, prefs: read(scope) });
    },
    save: (request, base) => {
      const { pref_reply_styles: styles, ...fields } = request;
      const current = get().prefs;
      commit(
        {
          ...current,
          ...fields,
          ...(styles ? { pref_reply_styles: { ...current.pref_reply_styles, ...styles } } : {}),
        },
        base
      );
    },
    setCustomStyleEnabled: (id, enabled, base) => {
      const current = get().prefs;
      commit(
        {
          ...current,
          custom_reply_style_enabled: { ...current.custom_reply_style_enabled, [id]: enabled },
        },
        base
      );
    },
    reset: () => {
      const { scope } = get();
      if (scope) write(scope, {});
      set({ prefs: {} });
    },
  };
});
