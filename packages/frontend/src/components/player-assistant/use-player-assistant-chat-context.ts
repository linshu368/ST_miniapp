'use client';

import { useEffect, useId, useMemo } from 'react';
import type {
  CharacterStatusBarData,
  GetCharacterMySettingsData,
  GetGenerationConfigData,
  GetModelCatalogData,
  PlayerAssistantModelTier,
  PlayerAssistantPageContext,
} from '@miniapp/shared';
import { useCharacterMySettingsQuery } from '@/lib/api/character-persona';
import { useGenerationConfigQuery } from '@/lib/api/generation-config';
import { useCharacterStatusBarQuery } from '@/lib/api/status-bar';
import { selectedFreeZoneModel } from '@/lib/free-zone';
import { usePlayerAssistantStore } from '@/stores/player-assistant-store';

function resolveModelSnapshot(
  catalog: GetModelCatalogData | undefined,
  guestChat: boolean
): { modelTier?: PlayerAssistantModelTier; modelLabel?: string } {
  if (guestChat) return { modelTier: 'free_zone', modelLabel: '畅聊引擎' };
  if (!catalog) return {};

  const freeModel = selectedFreeZoneModel(catalog);
  if (freeModel) {
    return {
      modelTier: 'free_zone',
      modelLabel: freeModel.display_name.slice(0, 60),
    };
  }

  const selectedId = catalog.selected_model_id ?? catalog.catalog.default_model_id;
  for (const tier of catalog.catalog.tiers) {
    const model = tier.models.find((item) => item.id === selectedId);
    if (model) {
      return {
        modelTier: tier.key,
        modelLabel: model.display_name.slice(0, 60),
      };
    }
  }
  return {};
}

function buildGenerationConfigSnapshot(
  genData: GetGenerationConfigData | undefined
): Partial<PlayerAssistantPageContext> {
  if (!genData) return {};
  const { config } = genData;

  const driveModeId = config.pref_drive_mode ?? genData.drive_modes?.default_mode_id;
  const driveModeLabel = genData.drive_modes?.modes.find((m) => m.id === driveModeId)?.ui_label;

  const wordCountLabel = genData.word_count_tiers.tiers.find(
    (t) => t.id === config.pref_word_count
  )?.ui_label;

  const narrativePersonLabel = config.pref_narrative_person
    ? genData.narrative_persons?.options.find((o) => o.id === config.pref_narrative_person)
        ?.ui_label
    : undefined;

  const enabledReplyStyleNames = (genData.reply_style_options ?? [])
    .filter((opt) => config.pref_reply_styles?.[opt.id] === true)
    .map((opt) => opt.name.slice(0, 40))
    .slice(0, 10);

  const customInstructionsLen = Math.min(500, config.pref_custom_instructions?.trim().length ?? 0);
  const enabledCustomStyleCount = Math.min(
    10,
    (config.custom_reply_styles ?? []).filter((item) => item.enabled).length
  );

  return {
    ...(driveModeLabel ? { driveModeLabel: driveModeLabel.slice(0, 40) } : {}),
    ...(wordCountLabel ? { wordCountLabel: wordCountLabel.slice(0, 40) } : {}),
    ...(narrativePersonLabel ? { narrativePersonLabel: narrativePersonLabel.slice(0, 40) } : {}),
    enabledReplyStyleNames,
    hasCustomInstructions: customInstructionsLen > 0,
    customInstructionsLength: customInstructionsLen,
    enabledCustomStyleCount,
    showOptions: config.pref_show_options,
    showMemory: config.pref_show_memory,
  };
}

function buildChatContextSnapshot(input: {
  characterId: string;
  guestChat: boolean;
  catalog: GetModelCatalogData | undefined;
  genData: GetGenerationConfigData | undefined;
  mySettings: GetCharacterMySettingsData | undefined;
  statusBar: CharacterStatusBarData | undefined;
  thinkingEnabled: boolean;
}): PlayerAssistantPageContext {
  const model = resolveModelSnapshot(input.catalog, input.guestChat);
  const gen = buildGenerationConfigSnapshot(input.genData);
  return {
    page: 'chat',
    pathname: `/chat/${input.characterId}`.slice(0, 240),
    ...model,
    ...gen,
    ...(!input.guestChat ? { thinkingEnabled: input.thinkingEnabled } : {}),
    ...(input.mySettings
      ? {
          personaMode: input.mySettings.persona.mode,
          hasCharacterNotes: input.mySettings.notes.trim().length > 0,
        }
      : {}),
    ...(input.statusBar ? { statusBarSource: input.statusBar.source } : {}),
  };
}

/**
 * 仅在聊天页用户打开「游玩AI助手」抽屉时，懒读取当前配置档位与开关状态（严格不读任何聊天正文与手写原文）。
 * 抽屉关闭时所有辅助查询保持 disabled，对正常聊天零额外请求与零重渲染。
 */
export function useSyncChatPlayerAssistantContext({
  characterId,
  guestChat,
  catalogData,
  thinkingEnabled,
}: {
  characterId: string;
  guestChat: boolean;
  catalogData: GetModelCatalogData | undefined;
  thinkingEnabled: boolean;
}) {
  const sourceId = useId();
  const open = usePlayerAssistantStore((s) => s.open);
  const enabled = open && !guestChat;

  const genConfig = useGenerationConfigQuery(enabled);
  const mySettings = useCharacterMySettingsQuery(characterId, enabled);
  const statusBar = useCharacterStatusBarQuery(characterId, enabled);

  const snapshot = useMemo(
    () =>
      open
        ? buildChatContextSnapshot({
            characterId,
            guestChat,
            catalog: catalogData,
            genData: genConfig.data,
            mySettings: mySettings.data,
            statusBar: statusBar.data,
            thinkingEnabled,
          })
        : null,
    [
      open,
      characterId,
      guestChat,
      catalogData,
      genConfig.data,
      mySettings.data,
      statusBar.data,
      thinkingEnabled,
    ]
  );

  useEffect(() => {
    const store = usePlayerAssistantStore.getState();
    if (snapshot) store.setChatContext(sourceId, snapshot);
    else store.clearChatContext(sourceId);
  }, [sourceId, snapshot]);

  useEffect(() => {
    return () => {
      usePlayerAssistantStore.getState().clearChatContext(sourceId);
    };
  }, [sourceId]);
}
