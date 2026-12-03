'use client';

import { create } from 'zustand';

/**
 * 阅读设置只存本机：字号、背景、行距、翻页方式。读不到存储（隐私模式）时用默认值。
 * 昼夜跟 App 走（「我的」里切换），背景在当前昼夜的两种里选，夜间、白天各记一个。
 */
const STORAGE_KEY = 'st_miniapp_novel_reader_v1';

export const READER_FONT_SIZES = [14, 15, 16, 17, 18, 19, 20, 22, 24, 26] as const;
/** 正文色比初版提亮一档（夜间更白、白天更黑），配合黑体 500 */
export const READER_THEMES = {
  night: { bg: '#1a1618', fg: '#e4dade', name: '夜间' },
  green: { bg: '#1f2723', fg: '#dbe4de', name: '墨绿' },
  paper: { bg: '#efe6d3', fg: '#251d16', name: '羊皮纸' },
  light: { bg: '#f7f5f2', fg: '#191617', name: '浅色' },
} as const;
export type ReaderTheme = keyof typeof READER_THEMES;
export const NIGHT_BACKGROUNDS = ['night', 'green'] as const;
export const DAY_BACKGROUNDS = ['paper', 'light'] as const;
export type NightBackground = (typeof NIGHT_BACKGROUNDS)[number];
export type DayBackground = (typeof DAY_BACKGROUNDS)[number];
export const READER_LINE_HEIGHTS = [
  { value: 1.6, label: '紧' },
  { value: 1.9, label: '适中' },
  { value: 2.2, label: '松' },
] as const;
export type ReaderMode = 'scroll' | 'page';

export interface ReaderSettings {
  fontSize: number;
  nightBg: NightBackground;
  dayBg: DayBackground;
  lineHeight: number;
  mode: ReaderMode;
}

const DEFAULTS: ReaderSettings = {
  fontSize: 18,
  nightBg: 'night',
  dayBg: 'paper',
  lineHeight: 1.9,
  mode: 'scroll',
};

function pick<T extends string>(options: readonly T[], ...values: unknown[]): T | undefined {
  return values.find((value): value is T => options.includes(value as T));
}

export function parseReaderSettings(raw: string | null): ReaderSettings {
  if (!raw) return DEFAULTS;
  try {
    // theme：改版前四种背景混在一起选，选过的那种落到对应昼夜那一格
    const value = JSON.parse(raw) as Partial<ReaderSettings> & { theme?: unknown };
    return {
      fontSize: READER_FONT_SIZES.includes(value.fontSize as (typeof READER_FONT_SIZES)[number])
        ? (value.fontSize as number)
        : DEFAULTS.fontSize,
      nightBg: pick(NIGHT_BACKGROUNDS, value.nightBg, value.theme) ?? DEFAULTS.nightBg,
      dayBg: pick(DAY_BACKGROUNDS, value.dayBg, value.theme) ?? DEFAULTS.dayBg,
      lineHeight: READER_LINE_HEIGHTS.some((item) => item.value === value.lineHeight)
        ? (value.lineHeight as number)
        : DEFAULTS.lineHeight,
      mode: value.mode === 'page' ? 'page' : 'scroll',
    };
  } catch {
    return DEFAULTS;
  }
}

interface ReaderSettingsState extends ReaderSettings {
  hydrated: boolean;
  hydrate: () => void;
  update: (patch: Partial<ReaderSettings>) => void;
}

export const useNovelReaderStore = create<ReaderSettingsState>((set, get) => ({
  ...DEFAULTS,
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return;
    let stored = DEFAULTS;
    try {
      stored = parseReaderSettings(window.localStorage.getItem(STORAGE_KEY));
    } catch {
      // 存储不可用：用默认值
    }
    set({ ...stored, hydrated: true });
  },
  update: (patch) => {
    set(patch);
    const { fontSize, nightBg, dayBg, lineHeight, mode } = get();
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ fontSize, nightBg, dayBg, lineHeight, mode })
      );
    } catch {
      // 存不下也不影响本次阅读
    }
  },
}));
