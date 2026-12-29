import { accountScope } from '@/lib/auth/session';

/** 人设预设只存在本机，按账号分开，跨卡可用（与春水一致）。 */
export interface PromptPreset {
  name: string;
  content: string;
}

const storageKey = () => `st_miniapp_advanced_prompt_presets:${accountScope()}`;

export function readPromptPresets(): PromptPreset[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey()) ?? '[]');
    return (Array.isArray(stored) ? stored : []).flatMap((item: Partial<PromptPreset> | null) =>
      typeof item?.name === 'string' && typeof item.content === 'string'
        ? [{ name: item.name, content: item.content }]
        : []
    );
  } catch {
    return [];
  }
}

/** 存不下（浏览器空间满了）时返回 false，原来的预设不受影响。 */
export function writePromptPresets(presets: PromptPreset[]): boolean {
  try {
    window.localStorage.setItem(storageKey(), JSON.stringify(presets));
    return true;
  } catch {
    return false;
  }
}

/** 新的排最前；同名的换成新内容。 */
export const withPromptPreset = (presets: PromptPreset[], preset: PromptPreset): PromptPreset[] => [
  preset,
  ...presets.filter(({ name }) => name !== preset.name),
];
