'use client';

import { create } from 'zustand';

const STORAGE_KEY = 'st_miniapp_advanced_chat';
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/** 会花星尘的四个动作，先提醒再做 */
export const SPEND_ACTIONS = ['regenerate', 'edit', 'continue_story', 'continue_reply'] as const;
export type SpendAction = (typeof SPEND_ACTIONS)[number];

export const ADVANCED_LOOK_RANGES = {
  background: { min: 0, max: 100, step: 1 },
  bubble: { min: 0, max: 100, step: 1 },
  font: { min: 80, max: 140, step: 5 },
  line: { min: 1.2, max: 2.4, step: 0.05 },
} as const;
export type AdvancedLookKey = keyof typeof ADVANCED_LOOK_RANGES;

export interface AdvancedChatPrefs {
  refusalTip: boolean;
  doneSound: boolean;
  showCost: boolean;
  confirmSpend: boolean;
  confirm: Record<SpendAction, boolean>;
  /** 点过「7 天内不再提醒」的动作，到这个时间之前不弹 */
  snoozedUntil: Partial<Record<SpendAction, number>>;
  look: Record<AdvancedLookKey, number>;
}

export const DEFAULT_ADVANCED_CHAT_PREFS: AdvancedChatPrefs = {
  refusalTip: true,
  doneSound: false,
  showCost: true,
  confirmSpend: true,
  confirm: { regenerate: true, edit: true, continue_story: true, continue_reply: true },
  snoozedUntil: {},
  look: { background: 100, bubble: 100, font: 100, line: 1.8 },
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** 逐项读回，类型或范围不对的那一项用默认值，不影响其他项 */
function pick<T extends object>(
  stored: unknown,
  defaults: T,
  valid: (key: keyof T, value: unknown) => boolean = (key, value) =>
    typeof value === typeof defaults[key]
): T {
  const source = record(stored);
  const result = { ...defaults };
  for (const key of Object.keys(defaults) as Array<keyof T>) {
    const value = source[key as string];
    if (valid(key, value)) result[key] = value as T[keyof T];
  }
  return result;
}

export function readAdvancedChatPrefs(stored: unknown): AdvancedChatPrefs {
  const source = record(stored);
  const { confirm, snoozedUntil: _snoozed, look, ...switches } = DEFAULT_ADVANCED_CHAT_PREFS;
  const snoozed = record(source.snoozedUntil);
  return {
    ...pick(source, switches),
    confirm: pick(source.confirm, confirm),
    snoozedUntil: Object.fromEntries(
      SPEND_ACTIONS.flatMap((action) =>
        typeof snoozed[action] === 'number' ? [[action, snoozed[action]]] : []
      )
    ),
    look: pick(source.look, look, (key, value) => {
      const { min, max } = ADVANCED_LOOK_RANGES[key];
      return typeof value === 'number' && value >= min && value <= max;
    }),
  };
}

interface AdvancedChatState {
  prefs: AdvancedChatPrefs;
  hydrated: boolean;
  hydrate: () => void;
  update: (patch: Partial<AdvancedChatPrefs>) => void;
}

export const useAdvancedChatStore = create<AdvancedChatState>((set, get) => ({
  prefs: DEFAULT_ADVANCED_CHAT_PREFS,
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return;
    let stored: unknown = {};
    try {
      stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}');
    } catch {
      // 读不到就用默认值
    }
    set({ prefs: readAdvancedChatPrefs(stored), hydrated: true });
  },
  update: (patch) => {
    const prefs = { ...get().prefs, ...patch };
    set({ prefs });
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // 写不进去只影响下次打开
    }
  },
}));

/** credits 为 0（畅聊）不用提醒；还不知道价格时照样提醒。 */
export function needsSpendConfirm(
  prefs: AdvancedChatPrefs,
  action: SpendAction,
  credits: number | null,
  now = Date.now()
): boolean {
  if (credits === 0 || !prefs.confirmSpend || !prefs.confirm[action]) return false;
  return (prefs.snoozedUntil[action] ?? 0) <= now;
}

export function snoozeSpendConfirm(action: SpendAction): void {
  const { prefs, update } = useAdvancedChatStore.getState();
  update({ snoozedUntil: { ...prefs.snoozedUntil, [action]: Date.now() + SNOOZE_MS } });
}
