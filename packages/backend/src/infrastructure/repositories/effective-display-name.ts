import { DEFAULT_USER_DISPLAY_NAME } from '@miniapp/shared';

/**
 * 「我的」页展示名口径：自定义 display_name > TG first_name > TG username > 「你」。
 * 不拼 last_name，与前端 getTelegramDefaultDisplayName 一致。
 */
export function resolveEffectiveDisplayName(
  row: {
    display_name: string | null;
    tg_first_name: string | null;
    tg_username: string | null;
  } | null
): string {
  if (!row) return DEFAULT_USER_DISPLAY_NAME;
  return (
    row.display_name?.trim() ||
    row.tg_first_name?.trim() ||
    row.tg_username?.trim() ||
    DEFAULT_USER_DISPLAY_NAME
  );
}

/**
 * 故事里的 {{user}}：偏好里的故事名字（全局）> TG first_name > TG username > 「你」。
 * 刻意不用「我的」页公开昵称 display_name——它同时是角色卡作者署名，与故事里怎么称呼玩家无关。
 */
export function resolveStoryName(
  storyName: string | null | undefined,
  names: { tg_first_name: string | null; tg_username: string | null } | null
): string {
  return (
    storyName?.trim() ||
    names?.tg_first_name?.trim() ||
    names?.tg_username?.trim() ||
    DEFAULT_USER_DISPLAY_NAME
  );
}
