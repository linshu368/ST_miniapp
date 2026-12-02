import { z } from 'zod';

/**
 * 叙述人称：回复偏好里的「第一人称 / 第三人称」，可以都不选（= 不注入，照旧）。
 * 运营在 runtime_config.narrative_person_config 维护按钮名、注入主体模板 {{PERSON_RULES}} 的规则
 * 和注入 {{PERSON_REMINDER}} 的末尾提醒；用户的选择存在 app_core.user_preferences.pref_narrative_person。
 * 与剧情模式不同，这里没有默认档。
 */
export const NARRATIVE_PERSON_CONFIG_KEY = 'narrative_person_config';
export const MAX_NARRATIVE_PERSONS = 4;

/** 故事里称呼玩家的名字（user_preferences.pref_story_name），全局生效。 */
export const STORY_NAME_MAX_LENGTH = 16;

/** 稳定 id，写进用户偏好与每轮日志；改名只改 ui_label，不改 id。 */
export const NarrativePersonIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

export const NarrativePersonOptionSchema = z
  .object({
    id: NarrativePersonIdSchema,
    /** 抽屉按钮上的名字 */
    ui_label: z.string().trim().min(1, '请填写名称').max(8, '名称不超过 8 个字'),
    /** 注入 {{PERSON_RULES}} 的完整规则；可用 {{user}} 指代玩家的故事名字 */
    rules: z.string().trim().min(1, '请填写规则').max(4000),
    /** 注入 {{PERSON_REMINDER}} 的一句末尾提醒；可留空 */
    reminder: z.string().trim().max(300, '提醒不超过 300 个字'),
    enabled: z.boolean(),
    sort_order: z.number().int().nonnegative(),
  })
  .strict();

export const NarrativePersonConfigSchema = z
  .object({
    options: z.array(NarrativePersonOptionSchema).min(1).max(MAX_NARRATIVE_PERSONS),
  })
  .strict()
  .superRefine((value, ctx) => {
    const ids = value.options.map((option) => option.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: '人称 id 不能重复' });
    }
  });

export type NarrativePersonOption = z.infer<typeof NarrativePersonOptionSchema>;
export type NarrativePersonConfig = z.infer<typeof NarrativePersonConfigSchema>;

/** 运营平台首次编辑时的起点：两项都停用，规则由运营填好再启用。 */
export const DEFAULT_NARRATIVE_PERSON_CONFIG = {
  options: [
    { id: 'first', ui_label: '第一人称', rules: '', reminder: '', enabled: false, sort_order: 0 },
    { id: 'third', ui_label: '第三人称', rules: '', reminder: '', enabled: false, sort_order: 1 },
  ],
};

/** 运营平台编辑中的草稿：允许暂时不完整，保存前再按 NarrativePersonConfigSchema 校验。 */
export const EditableNarrativePersonConfigSchema = z.object({
  options: z.array(
    z.object({
      id: z.string(),
      ui_label: z.string(),
      rules: z.string(),
      reminder: z.string(),
      enabled: z.boolean(),
      sort_order: z.number().int().nonnegative(),
    })
  ),
});
export type EditableNarrativePersonConfig = z.infer<typeof EditableNarrativePersonConfigSchema>;

/** 下发给 MiniApp 的公开部分：只含启用项的 id 与按钮名，不含规则。 */
export const PublicNarrativePersonsSchema = z
  .object({
    options: z.array(
      z.object({ id: NarrativePersonIdSchema, ui_label: z.string().min(1).max(8) }).strict()
    ),
  })
  .strict();
export type PublicNarrativePersons = z.infer<typeof PublicNarrativePersonsSchema>;

export function enabledNarrativePersons(config: NarrativePersonConfig): NarrativePersonOption[] {
  return config.options
    .filter((option) => option.enabled)
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order);
}

/** 存值只在启用项里匹配；没选、已停用、已删除都视为没选。 */
export function resolveNarrativePerson(
  storedId: string | null | undefined,
  config: NarrativePersonConfig | null
): NarrativePersonOption | null {
  if (!storedId || !config) return null;
  return enabledNarrativePersons(config).find((option) => option.id === storedId) ?? null;
}

export function toPublicNarrativePersons(config: NarrativePersonConfig): PublicNarrativePersons {
  return {
    options: enabledNarrativePersons(config).map(({ id, ui_label }) => ({ id, ui_label })),
  };
}
