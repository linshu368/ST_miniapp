'use client';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { PatchGenerationConfigRequest } from '@miniapp/shared';
import { useFillPlayerName } from '@/components/continuations/continuation-text';
import { useCoalescedKeyedSave } from '@/hooks/use-coalesced-preference-save';
import { useDebouncedPreferenceDraft } from '@/hooks/use-debounced-preference-draft';
import {
  useGenerationConfigQuery,
  usePatchGenerationConfigMutation,
} from '@/lib/api/generation-config';
import { useUserProfileStore } from '@/stores/user-profile-store';
import { useChatEnrichReady } from './chat-entry-readiness';
import { isInstructionSlotEnabled } from './chat-generation-settings-state';
import { claimReplyPreferenceGuide, initReplyStyleExplainAuto } from './reply-preference-display';
import { usePullDownToClose } from './use-pull-down-close';

export const MAX_CUSTOM_INSTRUCTIONS = 500;

type SlotKey = 'memory' | 'choice';

export const SLOT_CONFIG: ReadonlyArray<{
  key: SlotKey;
  label: string;
  preference: 'pref_show_memory' | 'pref_show_options';
}> = [
  { key: 'memory', label: '记忆栏', preference: 'pref_show_memory' },
  { key: 'choice', label: '可选项', preference: 'pref_show_options' },
];

/** 与服务端 normalizeStoryName 同口径：折叠空白、去首尾。 */
export function cleanStoryName(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

type LoadedConfig = NonNullable<ReturnType<typeof useGenerationConfigQuery>['data']>['config'];

function useTextPreferenceDrafts(
  config: LoadedConfig | undefined,
  patch: ReturnType<typeof usePatchGenerationConfigMutation>,
  setSaveFailed: (failed: boolean) => void
) {
  const savePreference = useCallback(
    async (request: PatchGenerationConfigRequest) => {
      setSaveFailed(false);
      try {
        await patch.mutateAsync(request);
        return true;
      } catch {
        setSaveFailed(true);
        return false;
      }
    },
    [patch, setSaveFailed]
  );
  const fillName = useFillPlayerName();
  const instructionsDraft = useDebouncedPreferenceDraft({
    serverValue: fillName(config?.pref_custom_instructions ?? ''),
    enabled: Boolean(config),
    normalize: (raw) => raw.trim(),
    onSave: (next) => savePreference({ pref_custom_instructions: next.length > 0 ? next : null }),
  });
  const storyNameDraft = useDebouncedPreferenceDraft({
    serverValue: config?.pref_story_name ?? '',
    enabled: Boolean(config),
    normalize: cleanStoryName,
    normalizeDisplayOnBlur: true,
    onSave: (next) => savePreference({ pref_story_name: next.length > 0 ? next : null }),
  });
  return { savePreference, instructionsDraft, storyNameDraft };
}

function useCoalescedPreferenceControls(
  config: LoadedConfig | undefined,
  savePreference: (request: PatchGenerationConfigRequest) => Promise<boolean>
) {
  const wordCount = useCoalescedKeyedSave<'wordCount', string>({
    onSave: (_key, id) => savePreference({ pref_word_count: id }),
  });
  const driveMode = useCoalescedKeyedSave<'driveMode', string>({
    onSave: (_key, id) => savePreference({ pref_drive_mode: id }),
  });
  const styles = useCoalescedKeyedSave<string, boolean>({
    onSave: (id, enabled) => savePreference({ pref_reply_styles: { [id]: enabled } }),
  });
  const slots = useCoalescedKeyedSave<SlotKey, boolean>({
    onSave: (key, next) => {
      const preference = key === 'memory' ? 'pref_show_memory' : 'pref_show_options';
      return savePreference({ [preference]: next });
    },
  });

  const toggleReplyStyle = (id: string) => {
    if (!config) return;
    const current = styles.hasOptimistic(id)
      ? styles.optimistic[id] === true
      : config.pref_reply_styles?.[id] === true;
    styles.save(id, !current);
  };

  const toggleSlot = (slot: (typeof SLOT_CONFIG)[number]) => {
    if (!config) return;
    const current = slots.hasOptimistic(slot.key)
      ? Boolean(slots.optimistic[slot.key])
      : isInstructionSlotEnabled(config[slot.preference]);
    slots.save(slot.key, !current);
  };

  return { wordCount, driveMode, styles, slots, toggleReplyStyle, toggleSlot };
}

export function useChatReplyPreferences() {
  const [open, setOpen] = useState(false);
  const enrichReady = useChatEnrichReady();
  const query = useGenerationConfigQuery(enrichReady || open);
  const patch = usePatchGenerationConfigMutation({
    shouldOptimisticallyUpdate: () => true,
  });
  const config = query.data?.config;
  const styleOptions = query.data?.reply_style_options ?? [];
  const driveModes = query.data?.drive_modes;
  const narrativePersons = query.data?.narrative_persons;
  const wordCountTiers = query.data?.word_count_tiers;
  const lengthOptions = (wordCountTiers?.tiers ?? [])
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [guideVisible, setGuideVisible] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const styleDescriptionId = useId();

  const { savePreference, instructionsDraft, storyNameDraft } = useTextPreferenceDrafts(
    config,
    patch,
    setSaveFailed
  );
  const controls = useCoalescedPreferenceControls(config, savePreference);
  const pendingWordCount = controls.wordCount.optimistic.wordCount ?? null;
  const pendingDriveMode = controls.driveMode.optimistic.driveMode ?? null;
  const activeWordCount =
    pendingWordCount ??
    (lengthOptions.some((tier) => tier.id === config?.pref_word_count)
      ? config?.pref_word_count
      : wordCountTiers?.default_tier_id);

  const pointerStartY = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const guideClaimed = useRef(false);

  useEffect(() => {
    if (guideClaimed.current) return;
    guideClaimed.current = true;
    const firstVisit = claimReplyPreferenceGuide();
    setGuideVisible(firstVisit);
    initReplyStyleExplainAuto(firstVisit);
  }, []);

  const applyStoryName = useUserProfileStore((s) => s.applyStoryName);
  const configLoaded = config !== undefined;
  const storyName = config?.pref_story_name;
  useEffect(() => {
    if (configLoaded) applyStoryName(storyName);
  }, [applyStoryName, configLoaded, storyName]);

  const changeOpen = (next: boolean) => {
    if (!next) {
      void instructionsDraft.flush();
      void storyNameDraft.flush();
    }
    setOpen(next);
    if (next) setGuideVisible(false);
  };
  usePullDownToClose(scroller, () => changeOpen(false));

  const changeWordCount = (id: string) => {
    if (!config || id === activeWordCount) return;
    controls.wordCount.save('wordCount', id);
  };

  const changeDriveMode = (id: string) => {
    const current = pendingDriveMode ?? config?.pref_drive_mode ?? driveModes?.default_mode_id;
    if (!config || id === current) return;
    controls.driveMode.save('driveMode', id);
  };

  return {
    open,
    query,
    config,
    styleOptions,
    driveModes,
    narrativePersons,
    wordCountTiers,
    lengthOptions,
    setScroller,
    guideVisible,
    instructionsDraft,
    storyNameDraft,
    pendingWordCount,
    saveFailed,
    pendingSlotValues: controls.slots.optimistic,
    pendingStyleValues: controls.styles.optimistic as Record<string, boolean>,
    pendingStyleRequests: controls.styles.pending as Record<string, boolean>,
    failedStyleValues: controls.styles.failed as Record<string, boolean>,
    pendingDriveMode,
    driveModeFailed: Boolean(controls.driveMode.failed.driveMode),
    styleDescriptionId,
    activeWordCount,
    pointerStartY,
    suppressClick,
    changeOpen,
    changeWordCount,
    changeDriveMode,
    saveInstructions: () => void instructionsDraft.flush(),
    toggleReplyStyle: controls.toggleReplyStyle,
    toggleSlot: controls.toggleSlot,
  };
}
