'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CREATOR_TEST_MAX_ROUNDS,
  DEFAULT_FREE_ZONE_MODEL_ID,
  countCreatorTestRounds,
  type ChatMessage,
  type CreatorTestTurnOptions,
  type PublicFreeZoneModel,
} from '@miniapp/shared';
import { useConversationQuery } from '@/lib/api/conversations';
import { useModelCatalogQuery } from '@/lib/api/models';
import { useTextPostprocessVersions } from '@/lib/api/text-postprocess';
import { accountScope } from '@/lib/auth/session';
import { useTelegramBackButton } from '@/lib/telegram';
import { useVisualViewportHeight } from '@/lib/use-visual-viewport-height';
import { useUserProfileStore } from '@/stores/user-profile-store';
import { useCreatorTestPreferencesStore } from '@/stores/creator-test-preferences-store';
import { useCreatorAssistantContextStore } from '@/stores/creator-assistant-context-store';
import { useChatPreferences } from '@/hooks/use-chat-entry';
import { useChatHistory } from '@/hooks/use-chat-history';
import { useChatChoices } from '@/hooks/use-chat-page-actions';
import { useChatPreferenceGuard } from '@/hooks/use-chat-preference-guard';
import { useConversationTurn } from '@/hooks/use-conversation-turn';
import { useMemoryDraft } from '@/hooks/use-memory-draft';
import { useThinkingNotice } from '@/hooks/use-thinking-notice';
import { useCreatorTestSession, type CreatorTestField } from './use-creator-test-session';
import { useCreatorTestUndo } from './use-creator-test-undo';
import { CREATOR_LIST_PATH, creatorEditorPath, creatorTestPath } from './creator-test-paths';

const ENGINE_KEY = (scope: string) => `st_miniapp_creator_test_engine:${scope}`;

/** 试聊用哪个畅聊模型：本机记住；记住的下架了就用默认畅聊。 */
function useCreatorTestEngine(scope: string, models: PublicFreeZoneModel[]) {
  const [stored, setStored] = useState<string | null>(null);
  useEffect(() => {
    try {
      setStored(window.localStorage.getItem(ENGINE_KEY(scope)));
    } catch {
      setStored(null);
    }
  }, [scope]);
  const model =
    models.find((item) => item.id === stored) ??
    models.find((item) => item.id === DEFAULT_FREE_ZONE_MODEL_ID) ??
    models[0] ??
    null;
  const choose = useCallback(
    (id: string) => {
      setStored(id);
      try {
        window.localStorage.setItem(ENGINE_KEY(scope), id);
      } catch {
        // 存不下就只在这次打开里生效
      }
    },
    [scope]
  );
  return { models, model, choose };
}

type TurnInput = { mode: 'send' | 'regenerate'; content?: string };

function visibleMessages(
  messages: ChatMessage[],
  clearing: boolean,
  hiddenTurn: number | null
): ChatMessage[] {
  if (clearing) return messages.filter((message) => message.turn_index === 0);
  if (hiddenTurn === null) return messages;
  return messages.filter((message) => message.turn_index !== hiddenTurn);
}

type Turn = ReturnType<typeof useConversationTurn>;
type Undo = ReturnType<typeof useCreatorTestUndo>;

/**
 * 发送：先把还在撤销期的删除提交掉（不然后端还按删之前的轮数算）；满 8 轮不再发。
 * 清空还在撤销期就发了：先真的清空，等新的一段打开后再发这一句。
 */
function useCreatorTestSend({
  turn,
  undo,
  ready,
  sessionId,
  full,
  draft,
  setDraft,
  sync,
  onBeforeRun,
}: {
  turn: Turn;
  undo: Undo;
  ready: boolean;
  sessionId: string | null;
  full: boolean;
  draft: string;
  setDraft: ReturnType<typeof useMemoryDraft>['setValue'];
  sync: () => Promise<CreatorTestField[]>;
  onBeforeRun: (input: TurnInput, changed: CreatorTestField[]) => void;
}) {
  const baseGuard = useChatPreferenceGuard(turn.runTurn);
  const { flush, clearing } = undo;
  const { setStreamError } = turn;
  // 每一轮（发送、重写、点选项）开始前先把抽屉里改过的设定同步进这一段，回复才按新的来
  const runTurn = useCallback(
    async (input: TurnInput) => {
      await flush();
      let changed: CreatorTestField[];
      try {
        changed = await sync();
      } catch (error) {
        setStreamError(
          error instanceof Error && error.message ? error.message : '改过的设定没同步上，再试一次'
        );
        const content = input.mode === 'send' ? input.content : undefined;
        if (content) setDraft((current) => (current.trim() ? current : content));
        return;
      }
      onBeforeRun(input, changed);
      await baseGuard.runTurn(input);
    },
    [baseGuard, flush, onBeforeRun, setDraft, setStreamError, sync]
  );
  const guard = useMemo(
    () => ({
      saving: baseGuard.saving,
      canDispatch: () => baseGuard.canDispatch() && !full,
      runTurn,
    }),
    [baseGuard, full, runTurn]
  );
  const queued = useRef<string | null>(null);
  const handleSend = async () => {
    const content = draft.trim();
    if (!content || !guard.canDispatch() || turn.generating) return;
    setDraft('');
    if (!clearing) {
      void guard.runTurn({ mode: 'send', content });
      return;
    }
    queued.current = content;
    if (!(await flush())) {
      queued.current = null;
      setDraft((current) => (current.trim() ? current : content));
    }
  };
  useEffect(() => {
    const content = queued.current;
    if (!content || !ready || clearing || turn.generating) return;
    queued.current = null;
    void baseGuard.runTurn({ mode: 'send', content });
  }, [ready, sessionId, clearing, turn.generating, baseGuard]);
  return { guard, handleSend };
}

/** 返回去我的创作、切回编辑：离开前把没撤销的动作提交掉。 */
function useCreatorTestNavigation({
  characterId,
  flush,
  flushDraft,
  leave,
  closePanel,
}: {
  characterId: string;
  flush: () => Promise<boolean>;
  flushDraft: () => Promise<boolean>;
  leave: () => void;
  /** 抽屉开着时返回键先关抽屉；关了返回 true */
  closePanel: () => boolean;
}) {
  const router = useRouter();
  const goBack = useCallback(() => {
    if (closePanel()) return;
    void flush();
    leave();
  }, [closePanel, flush, leave]);
  useTelegramBackButton(goBack);
  const toEditor = useCallback(async () => {
    void flush();
    // 抽屉里刚改的要先落进本机草稿，编辑页打开读到的才是最新的
    await flushDraft();
    router.replace(creatorEditorPath(characterId), { scroll: false });
  }, [characterId, flush, flushDraft, router]);
  return { goBack, toEditor };
}

/** 改设定后重写：旧回复留一份「上一版」对比；发新的一轮就不再需要了。 */
function usePreviousReply(turn: Turn, sessionId: string | null) {
  const [previous, setPrevious] = useState<{
    sessionId: string;
    turnIndex: number;
    text: string;
  } | null>(null);
  const lastMessage = useRef(turn.lastMessage);
  lastMessage.current = turn.lastMessage;
  const onBeforeRun = useCallback(
    (input: TurnInput, changed: CreatorTestField[]) => {
      if (input.mode === 'send') return setPrevious(null);
      const last = lastMessage.current;
      if (changed.length === 0 || !sessionId || last?.role !== 'assistant' || last.turn_index < 1)
        return;
      setPrevious({ sessionId, turnIndex: last.turn_index, text: last.content });
    },
    [sessionId]
  );
  return { previous: previous?.sessionId === sessionId ? previous : null, onBeforeRun };
}

/** 一段最多 8 轮，首屏只给最近几轮：把更早的一次读全，轮数才数得准。
 * 每个分页边界只自动读一次：读失败不原地重试（「更早的消息没能加载出来」会提示）。 */
function useLoadWholeSegment(
  history: ReturnType<typeof useChatHistory>,
  ready: boolean,
  sessionId: string | null
) {
  const { hasMoreEarlier, loadingEarlier, handleLoadEarlier } = history;
  const oldestTurn = history.persisted[0]?.turn_index;
  const autoLoaded = useRef<string | null>(null);
  useEffect(() => {
    const boundary = `${sessionId}:${oldestTurn}`;
    if (!ready || !hasMoreEarlier || loadingEarlier || autoLoaded.current === boundary) return;
    autoLoaded.current = boundary;
    void handleLoadEarlier();
  }, [ready, sessionId, oldestTurn, hasMoreEarlier, loadingEarlier, handleLoadEarlier]);
}

/** 每一轮带上的试聊参数：当前选的畅聊模型 + 试聊那份「自定义」（发出时再读，不吃旧值）。 */
function useCreatorTestTurnOptions(modelId: string | null) {
  const engineId = useRef<string | null>(modelId);
  engineId.current = modelId;
  return useCallback((): CreatorTestTurnOptions => {
    const prefs = useCreatorTestPreferencesStore.getState().prefs;
    return {
      model_id: engineId.current,
      ...(Object.keys(prefs).length > 0 ? { preferences: prefs } : {}),
    };
  }, []);
}

/** 「改设定」抽屉的开关，以及抽屉里两个动作（都先收起抽屉，让作者看着新回复出字）。 */
function useSettingsPanel({
  guard,
  undo,
}: {
  guard: { runTurn: (input: TurnInput) => Promise<void> };
  undo: Undo;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openRef = useRef(settingsOpen);
  openRef.current = settingsOpen;
  // 抽屉占着下半屏时，写卡助手的浮标先收起，免得压住输入框
  const setFabHidden = useCreatorAssistantContextStore((state) => state.setFabHidden);
  useEffect(() => {
    setFabHidden(settingsOpen);
    return () => setFabHidden(false);
  }, [settingsOpen, setFabHidden]);
  const closePanel = useCallback(() => {
    if (!openRef.current) return false;
    setSettingsOpen(false);
    return true;
  }, []);
  return {
    settingsOpen,
    setSettingsOpen,
    closePanel,
    /** 用抽屉里改过的设定把最后一条回复重写一遍（不算轮数） */
    regenerateWithSettings: () => {
      setSettingsOpen(false);
      void guard.runTurn({ mode: 'regenerate' });
    },
    restartWithOpening: () => {
      setSettingsOpen(false);
      undo.clear('已按新开场白重来');
    },
  };
}

export function useCreatorTestChat(characterId: string) {
  const router = useRouter();
  const userScope = accountScope();
  const preferences = useChatPreferences(userScope);
  const session = useCreatorTestSession(characterId);
  const { sessionId } = session;
  const conversationQuery = useConversationQuery(sessionId ?? undefined);
  const ready = Boolean(sessionId) && conversationQuery.isSuccess;
  const { value: draft, setValue: setDraft } = useMemoryDraft(`creator-test:${characterId}`);
  const [editingMessage, setEditingMessage] = useState(false);
  const history = useChatHistory(sessionId, conversationQuery.data, () =>
    turn.setStreamError('更早的消息没能加载出来')
  );
  const catalog = useModelCatalogQuery({ characterId });
  const engine = useCreatorTestEngine(userScope, catalog.data?.free_zone?.models ?? []);
  const creatorTest = useCreatorTestTurnOptions(engine.model?.id ?? null);
  const thinkingNotice = useThinkingNotice(engine.model?.id ?? null);
  const leave = useCallback(() => router.push(CREATOR_LIST_PATH), [router]);
  const turn = useConversationTurn({
    characterId,
    sessionId,
    selectedModelId: engine.model?.id ?? null,
    firstTokenDeadlineMs: catalog.data?.catalog.first_token_deadline_ms,
    thinkingEnabled: preferences.thinkingEnabled,
    persistedMessages: history.persisted,
    returnTo: creatorTestPath(characterId),
    onSessionGone: session.reopen,
    goBack: leave,
    onRestoreSendContent: (content) => setDraft((current) => (current.trim() ? current : content)),
    onThinkingIgnored: thinkingNotice.onThinkingIgnored,
    creatorTest,
  });
  const undo = useCreatorTestUndo({ restart: session.restart, onError: turn.setStreamError });
  const messages = useMemo(
    () => visibleMessages(turn.messages, undo.clearing, undo.hiddenTurn),
    [turn.messages, undo.clearing, undo.hiddenTurn]
  );
  const rounds = countCreatorTestRounds(messages);
  const full = rounds >= CREATOR_TEST_MAX_ROUNDS;

  useLoadWholeSegment(history, ready, sessionId);

  const previousReply = usePreviousReply(turn, sessionId);
  const { guard, handleSend } = useCreatorTestSend({
    turn,
    undo,
    ready,
    sessionId,
    full,
    draft,
    setDraft,
    sync: session.sync,
    onBeforeRun: previousReply.onBeforeRun,
  });
  const panel = useSettingsPanel({ guard, undo });

  const choices = useChatChoices({
    sessionId,
    messages,
    generating: turn.generating,
    creatingBranch: false,
    editingMessage,
    serverBusy: turn.serverBusy,
    sessionReady: ready,
    refreshing: conversationQuery.isFetching,
    querySettled: conversationQuery.isSuccess,
    dataUpdatedAt: conversationQuery.dataUpdatedAt,
    guard,
  });
  const { goBack, toEditor } = useCreatorTestNavigation({
    characterId,
    flush: undo.flush,
    flushDraft: session.flushDraft,
    leave,
    closePanel: panel.closePanel,
  });

  return {
    characterId,
    userScope,
    session,
    ready,
    preferences,
    draft,
    setDraft,
    editingMessage,
    setEditingMessage,
    history,
    catalog,
    engine,
    thinkingNotice,
    turn,
    guard,
    undo,
    messages,
    rounds,
    full,
    choices,
    versionStates: useTextPostprocessVersions(messages),
    displayName: useUserProfileStore((state) => state.displayName),
    viewportHeight: useVisualViewportHeight(),
    handleSend,
    goBack,
    toEditor: () => void toEditor(),
    settingsOpen: panel.settingsOpen,
    setSettingsOpen: panel.setSettingsOpen,
    regenerateWithSettings: panel.regenerateWithSettings,
    restartWithOpening: panel.restartWithOpening,
    previousReply: previousReply.previous,
    clear: () => undo.clear(),
    restartForChanges: () => undo.clear('已按新设定重来'),
    deleteRound: (message: ChatMessage) => undo.deleteRound(message, turn.messages),
  };
}

export type CreatorTestChatModel = ReturnType<typeof useCreatorTestChat>;
