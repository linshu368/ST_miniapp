'use client';

import { useMemo } from 'react';
import {
  CONTINUATION_CARD_SETTING_KEYS,
  CONTINUATION_PLAY_SETTING_KEYS,
  StatusBarTemplateDraftSchema,
  type ContinuationCardSettingKey,
  type ContinuationPlaySettingKey,
  type ContinuationSettingsView,
  type GetGenerationConfigData,
} from '@miniapp/shared';
import { useGenerationConfigQuery } from '@/lib/api/generation-config';

export const CARD_SETTING_LABELS: Record<ContinuationCardSettingKey, string> = {
  character_notes: '补充设定',
  persona: '人设',
  status_bar_detail: '状态栏',
  memory_request: '记忆栏要求',
  reply_guide_off: '作者回复要求',
};

export const PLAY_SETTING_LABELS: Record<ContinuationPlaySettingKey, string> = {
  reply_styles: '回复风格',
  word_count: '回复长度',
  drive_mode: '剧情模式',
  narrative_person: '人称',
  prose: '文风偏好',
};

export type ContinuationSettingItem =
  | { group: 'card'; key: ContinuationCardSettingKey; label: string; text: string }
  | { group: 'play'; key: ContinuationPlaySettingKey; label: string; text: string };

function statusBarText(value: unknown): string {
  const parsed = StatusBarTemplateDraftSchema.safeParse(value);
  if (!parsed.success) return 'TA 的样式';
  const names = parsed.data.sections.flatMap((section) => section.items.map((item) => item.name));
  return names.length ? names.join(' / ') : 'TA 的样式';
}

function cardText(view: ContinuationSettingsView['card'], key: ContinuationCardSettingKey) {
  switch (key) {
    case 'character_notes':
    case 'memory_request':
      return view[key]?.trim() || null;
    case 'persona':
      return view.persona ? `${view.persona.name}：${view.persona.description}` : null;
    case 'status_bar_detail':
      return view.status_bar_detail === undefined || view.status_bar_detail === null
        ? null
        : statusBarText(view.status_bar_detail);
    case 'reply_guide_off':
      return view.reply_guide_off === undefined ? null : view.reply_guide_off ? '关' : '开';
  }
}

function playText(
  view: ContinuationSettingsView['play'],
  key: ContinuationPlaySettingKey,
  config: GetGenerationConfigData | undefined
) {
  switch (key) {
    case 'reply_styles': {
      const ids = Object.entries(view.reply_styles ?? {})
        .filter(([, on]) => on)
        .map(([id]) => id);
      if (!ids.length) return null;
      const options = config?.reply_style_options ?? [];
      return ids.map((id) => options.find((option) => option.id === id)?.name ?? id).join('、');
    }
    case 'word_count':
      return view.word_count
        ? (config?.word_count_tiers.tiers.find((tier) => tier.id === view.word_count)?.ui_label ??
            view.word_count)
        : null;
    case 'drive_mode':
      return view.drive_mode
        ? (config?.drive_modes?.modes.find((mode) => mode.id === view.drive_mode)?.ui_label ??
            view.drive_mode)
        : null;
    case 'narrative_person':
      return view.narrative_person
        ? (config?.narrative_persons?.options.find((option) => option.id === view.narrative_person)
            ?.ui_label ?? view.narrative_person)
        : null;
    case 'prose':
      return view.prose?.trim() || null;
  }
}

/** 续章带上的设定，按「卡上的 5 项、玩法 5 项」的固定顺序列出分享者真设过的那些。 */
export function useContinuationSettingItems(
  view: ContinuationSettingsView | undefined
): ContinuationSettingItem[] {
  const needsLabels = Boolean(
    view &&
    (view.play.reply_styles ||
      view.play.word_count ||
      view.play.drive_mode ||
      view.play.narrative_person)
  );
  const config = useGenerationConfigQuery(needsLabels);
  return useMemo(() => {
    if (!view) return [];
    const items: ContinuationSettingItem[] = [];
    for (const key of CONTINUATION_CARD_SETTING_KEYS) {
      const text = cardText(view.card, key);
      if (text !== null) items.push({ group: 'card', key, label: CARD_SETTING_LABELS[key], text });
    }
    for (const key of CONTINUATION_PLAY_SETTING_KEYS) {
      const text = playText(view.play, key, config.data);
      if (text !== null) items.push({ group: 'play', key, label: PLAY_SETTING_LABELS[key], text });
    }
    return items;
  }, [view, config.data]);
}
