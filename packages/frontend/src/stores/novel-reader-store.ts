'use client';

import { create } from 'zustand';

/** 阅读设置只存本机：字号、背景、行距、翻页方式。读不到存储（隐私模式）时用默认值。 */
const STORAGE_KEY = 'st_miniapp_novel_reader_v1';

export const READER_FONT_SIZES = [14, 15, 16, 17, 18, 19, 20, 22, 24, 26] as const;
export const READER_THEMES = {
  night: { bg: '#1a1618', fg: '#cfc5ca', name: '夜间' },
  paper: { bg: '#efe6d3', fg: '#3a3027', name: '羊皮纸' },
  light: { bg: '#f7f5f2', fg: '#2a2627', name: '浅色' },
  green: { bg: '#1f2723', fg: '#c6d0c9', name: '墨绿' },
} as const;
export type ReaderTheme = keyof typeof READER_THEMES;
export const READER_LINE_HEIGHTS = [
  { value: 1.6, label: '紧' },
  { value: 1.9, label: '适中' },
  { value: 2.2, label: '松' },
] as const;
export type ReaderMode = 'scroll' | 'page';

export interface ReaderSettings {
  fontSize: number;
  theme: ReaderTheme;
  lineHeight: number;
  mode: ReaderMode;
}

const DEFAULTS: ReaderSettings = { fontSize: 18, theme: 'night', lineHeight: 1.9, mode: 'scroll' };

export function parseReaderSettings(raw: string | null): ReaderSettings {
  if (!raw) return DEFAULTS;
  try {
    const value = JSON.parse(raw) as Partial<ReaderSettings>;
    return {
      fontSize: READER_FONT_SIZES.includes(value.fontSize as (typeof READER_FONT_SIZES)[number])
        ? (value.fontSize as number)
        : DEFAULTS.fontSize,
      theme: value.theme && value.theme in READER_THEMES ? value.theme : DEFAULTS.theme,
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
    const { fontSize, theme, lineHeight, mode } = get();
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ fontSize, theme, lineHeight, mode })
      );
    } catch {
      // 存不下也不影响本次阅读
    }
  },
}));
