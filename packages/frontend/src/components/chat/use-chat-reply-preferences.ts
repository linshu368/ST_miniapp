'use client';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { PatchGenerationConfigRequest } from '@miniapp/shared';
import { useDebouncedPreferenceDraft } from '@/hooks/use-debounced-preference-draft';
import {
  useGenerationConfigQuery,
  usePatchGenerationConfigMutation,
} from '@/lib/api/generation-config';
import { useChatEnrichReady } from './chat-entry-readiness';
import { isInstructionSlotEnabled } from './chat-generation-settings-state';
import { claimReplyPreferenceGuide, initReplyStyleExplainAuto } from './reply-preference-display';
import { useUserProfileStore } from '@/stores/user-profile-store';
import { usePullDownToClose } from './use-pull-down-close';
export const MAX_CUSTOM_INSTRUCTIONS = 500;

type SlotKey = 'memory' | 'choice';
type PendingSlotValues = Partial<Record<SlotKey, boolean>>;

export const SLOT_CONFIG: ReadonlyArray<{
  key: SlotKey;
  label: string;
  preference: 'pref_show_memory' | 'pref_show_options';
}> = [
  { key: 'memory', label: '记忆栏', preference: 'pref_show_memory' },
  { key: 'choice', label: '可选项', preference: 'pref_show_options' },
];

function useInstructionsPreferenceDraft(
  config: ReturnType<typeof useGenerationConfigQuery>['data'] extends infer D
    ? D extends { config: infer C }
      ? C | undefined
      : undefined
    : undefined,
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
  const instructionsDraft = useDebouncedPreferenceDraft({
    serverValue: config?.pref_custom_instructions ?? '',
    enabled: Boolean(config),
    normalize: (raw) => raw.trim(),
    onSave: (next) => savePreference({ pref_custom_instructions: next.length > 0 ? next : null }),
  });
  return { savePreference, instructionsDraft };
}

function useReplyPreferenceState() {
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
  const [pendingWordCount, setPendingWordCount] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [pendingSlotValues, setPendingSlotValues] = useState<PendingSlotValues>({});
  const [pendingStyleValues, setPendingStyleValues] = useState<Record<string, boolean>>({});
  const [failedStyleValues, setFailedStyleValues] = useState<Record<string, boolean>>({});
  const [pendingDriveMode, setPendingDriveMode] = useState<string | null>(null);
  const [driveModeFailed, setDriveModeFailed] = useState(false);
  const styleDescriptionId = useId();
  const { savePreference, instructionsDraft } = useInstructionsPreferenceDraft(
    config,
    patch,
    setSaveFailed
  );
  const activeWordCount =
    pendingWordCount ??
    (lengthOptions.some((tier) => tier.id === config?.pref_word_count)
      ? config?.pref_word_count
      : wordCountTiers?.default_tier_id);
  const saving =
    patch.isPending ||
    pendingWordCount !== null ||
    pendingDriveMode !== null ||
    Object.keys(pendingSlotValues).length > 0 ||
    Object.keys(pendingStyleValues).length > 0;
  const pointerStartY = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const guideClaimed = useRef(false);

  useEffect(() => {
    if (guideClaimed.current) return;
    guideClaimed.current = true;
    const firstVisit = claimReplyPreferenceGuide();
    setGuideVisible(firstVisit);
    // 领引导的结果顺带区分新旧设备：只有新设备前两次打开「自定义」时自动展开回复风格说明
    initReplyStyleExplainAuto(firstVisit);
  }, []);

  // 故事名字同步给 markdown 的 {{user}} 兜底替换；不让聊天正文组件依赖接口层。
  const applyStoryName = useUserProfileStore((s) => s.applyStoryName);
  const configLoaded = config !== undefined;
  const storyName = config?.pref_story_name;
  useEffect(() => {
    if (configLoaded) applyStoryName(storyName);
  }, [applyStoryName, configLoaded, storyName]);

  const changeOpen = (next: boolean) => {
    if (!next) void instructionsDraft.flush();
    setOpen(next);
    if (next) setGuideVisible(false);
  };
  // 内容已滚到顶时继续下拉，整个回复偏好收起。
  usePullDownToClose(scroller, () => changeOpen(false));

  return {
    open,
    query,
    patch,
    savePreference,
    config,
    styleOptions,
    driveModes,
    narrativePersons,
    wordCountTiers,
    lengthOptions,
    setScroller,
    guideVisible,
    instructionsDraft,
    pendingWordCount,
    setPendingWordCount,
    saveFailed,
    setSaveFailed,
    pendingSlotValues,
    setPendingSlotValues,
    pendingStyleValues,
    setPendingStyleValues,
    failedStyleValues,
    setFailedStyleValues,
    pendingDriveMode,
    setPendingDriveMode,
    driveModeFailed,
    setDriveModeFailed,
    styleDescriptionId,
    activeWordCount,
    saving,
    pointerStartY,
    suppressClick,
    changeOpen,
  };
}
function useReplyPreferenceWrites(state: ReturnType<typeof useReplyPreferenceState>) {
  const {
    config,
    savePreference,
    instructionsDraft,
    pendingWordCount,
    setPendingWordCount,
    activeWordCount,
    pendingDriveMode,
    setPendingDriveMode,
    setDriveModeFailed,
    pendingSlotValues,
    setPendingSlotValues,
    pendingStyleValues,
    setPendingStyleValues,
    setFailedStyleValues,
  } = state;

  const changeWordCount = (id: string) => {
    if (!config || pendingWordCount !== null || id === activeWordCount) return;
    setPendingWordCount(id);
    void savePreference({ pref_word_count: id }).finally(() => setPendingWordCount(null));
  };

  const changeDriveMode = (id: string) => {
    if (!config || pendingDriveMode !== null || id === config.pref_drive_mode) return;
    setPendingDriveMode(id);
    setDriveModeFailed(false);
    void savePreference({ pref_drive_mode: id })
      .then((saved) => setDriveModeFailed(!saved))
      .finally(() => setPendingDriveMode(null));
  };

  const saveInstructions = () => {
    void instructionsDraft.flush();
  };

  const toggleReplyStyle = (id: string) => {
    if (!config || Object.prototype.hasOwnProperty.call(pendingStyleValues, id)) return;
    const next = config.pref_reply_styles?.[id] !== true;
    setPendingStyleValues((current) => ({ ...current, [id]: next }));
    setFailedStyleValues((current) => ({ ...current, [id]: false }));
    void savePreference({ pref_reply_styles: { [id]: next } })
      .then((saved) => {
        if (!saved) setFailedStyleValues((current) => ({ ...current, [id]: true }));
      })
      .finally(() => {
        setPendingStyleValues((current) => {
          if (current[id] !== next) return current;
          const { [id]: _completed, ...remaining } = current;
          return remaining;
        });
      });
  };

  const toggleSlot = (slot: (typeof SLOT_CONFIG)[number]) => {
    if (!config || Object.prototype.hasOwnProperty.call(pendingSlotValues, slot.key)) return;

    const enabled =
      pendingSlotValues[slot.key] ?? isInstructionSlotEnabled(config[slot.preference]);
    const next = !enabled;
    setPendingSlotValues((current) => ({ ...current, [slot.key]: next }));

    // 每次请求独立清理，避免连续修改不同偏好时后一次调用替换前一次回调。
    void savePreference({ [slot.preference]: next }).finally(() => {
      setPendingSlotValues((current) => {
        if (current[slot.key] !== next) return current;
        const { [slot.key]: _completed, ...remaining } = current;
        return remaining;
      });
    });
  };

  return { changeWordCount, changeDriveMode, saveInstructions, toggleReplyStyle, toggleSlot };
}
export function useChatReplyPreferences() {
  const state = useReplyPreferenceState();
  const writes = useReplyPreferenceWrites(state);
  const { patch: _patch, savePreference: _savePreference, ...view } = state;
  return { ...view, ...writes };
}
