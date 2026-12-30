'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import type { ChatMessage } from '@miniapp/shared';
import { useCharacterQuery, useCachedLobbyCharacters } from '@/lib/api/characters';
import type { ConversationTurnInput } from '@/lib/api/conversation-stream';
import { useModelCatalogQuery } from '@/lib/api/models';
import { useUserSettingsQuery } from '@/lib/api/settings';
import { useTextPostprocessVersions } from '@/lib/api/text-postprocess';
import { lobbyImageUrl } from '@/components/characters/character-card';
import { resolveSessionTitle } from '@/lib/api/conversations';
import { useUserProfileStore } from '@/stores/user-profile-store';
import { canPrefetchInBackground } from '@/lib/background-prefetch';
import {
  afterNavigationQuietWindow,
  isNavigationBackgroundAllowed,
} from '@/lib/navigation-quiet-window';
import { useVisualViewportHeight } from '@/lib/use-visual-viewport-height';
import { useChatEntry, useChatDraftRecovery, useChatLikes } from './use-chat-entry';
import { useChatHistory } from './use-chat-history';
import { useConversationBranch } from './use-conversation-branch';
import { useConversationTurn } from './use-conversation-turn';
import { useChatPreferenceGuard } from './use-chat-preference-guard';
import { useChatImage } from './use-chat-image';
import { useChatVoice } from './use-chat-voice';
import { useModelThinking } from './use-model-thinking';
import { useThinkingNotice } from './use-thinking-notice';
import { useApiConnectionWarmth } from './use-connection-warmth';
import { useChatBack, useChatChoices } from './use-chat-page-actions';
import { useBackgroundReplyHandoff } from './use-background-reply-handoff';
import { useGuestChatLimit } from './use-guest-chat-limit';
import { useHasGuestChat } from '@/lib/auth/session';
import { recordTelegramPmPermission } from '@/lib/api/growth';
import { hasTelegramWriteAccess, requestTelegramWriteAccess } from '@/lib/telegram/hooks';

const NO_MESSAGES: ChatMessage[] = [];
const TG_PM_PROMPTED_STORAGE_KEY = 'mijing:tg_pm_prompted_v1';
const TG_PM_PROMPT_TURN_INDEX = 4; // 即将发送第 5 轮用户消息时触发，每人终身最多 1 次

function maybeRequestTelegramWriteAccessOnTurn5(messages: ReadonlyArray<{ role: string }>): void {
  if (typeof window === 'undefined' || hasTelegramWriteAccess()) return;
  let userTurns = 0;
  for (const msg of messages) {
    if (msg.role === 'user') userTurns += 1;
  }
  if (userTurns < TG_PM_PROMPT_TURN_INDEX) return;
  try {
    if (window.localStorage.getItem(TG_PM_PROMPTED_STORAGE_KEY)) return;
    window.localStorage.setItem(TG_PM_PROMPTED_STORAGE_KEY, '1');
  } catch {
    return;
  }
  void requestTelegramWriteAccess().then((outcome) => {
    if (outcome === 'unavailable') return;
    void recordTelegramPmPermission(outcome).catch(() => {});
  });
}

interface ChatSendInput {
  creating: boolean;
  guard: { runTurn: (input: ConversationTurnInput) => Promise<unknown> };
  interceptSend: (content: string) => boolean;
  messages: ReadonlyArray<{ role: string }>;
}

/** 返回 false 表示没发出去（内容为空，或游客额度用完被拦下），调用方保留原来的输入。 */
function dispatchChatSend(
  { creating, guard, interceptSend, messages }: ChatSendInput,
  content: string,
  openingIndex?: number
): boolean {
  if (creating || !content || interceptSend(content)) return false;
  maybeRequestTelegramWriteAccessOnTurn5(messages);
  void guard.runTurn({ mode: 'send', content, openingIndex });
  return true;
}

function useChatReturnWarmup(href: string, ready: boolean): void {
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let timer: number | undefined;
    let idle: number | undefined;
    const cancel = () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') cancel();
    };
    const run = () => {
      if (!cancelled && canPrefetchInBackground() && isNavigationBackgroundAllowed()) {
        // Optional warming must never turn a successful chat entry into an unhandled error.
        try {
          void Promise.resolve(router.prefetch(href)).catch(() => {});
        } catch {
          /* best effort */
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    void afterNavigationQuietWindow().then(() => {
      if (cancelled || !canPrefetchInBackground()) return;
      if (window.requestIdleCallback) idle = window.requestIdleCallback(run, { timeout: 1500 });
      else timer = window.setTimeout(run, 500);
    });
    return () => {
      cancel();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [href, ready, router]);
}

/** 角色回复下面的两样附加内容：语音和画图。都在后台生成，不影响继续聊天。 */
function useReplyMedia(
  entry: ReturnType<typeof useChatEntry>,
  guest: boolean,
  enabled: boolean,
  onError: (message: string) => void
) {
  const { activeSessionId, session } = entry;
  const backgroundReady = entry.backgroundReady && enabled;
  const voice = useChatVoice(activeSessionId, backgroundReady, session.returnTo, onError);
  const image = useChatImage({
    sessionId: activeSessionId,
    ready: backgroundReady,
    guest,
    returnTo: session.returnTo,
    onError,
  });
  return { voice, image };
}

/** 顶栏和气泡要用的角色资料，以及这段对话是不是高级卡 */
function useChatCharacter(characterId: string, entry: ReturnType<typeof useChatEntry>) {
  const { session, activeSessionId } = entry;
  const characterQuery = useCharacterQuery(characterId, {
    sessionId: activeSessionId,
    enabled: entry.enrichReady || Boolean(entry.characterPanel),
    queuePriority: 'normal',
    staleTime: 60_000,
  });
  const cachedPublic = useCachedLobbyCharacters(false)?.characters;
  // Public names/covers may decorate the shell; frozen session versions must use their own key.
  const knownSession = session.conversationQuery.data?.session;
  // 高级卡用自己的对话页：没有语音、画图和回复后处理
  const advanced = knownSession?.card_format === 'advanced';
  const canUsePublic =
    !activeSessionId || Boolean(knownSession && !knownSession.character_version_id);
  const summary = canUsePublic ? cachedPublic?.find((item) => item.id === characterId) : undefined;
  return { character: characterQuery.data?.character ?? summary, advanced };
}

/** 高级卡：玩家不说话，让对方接着往下写 */
const CONTINUE_STORY = { mode: 'send', content: '', continueStory: true } as const;

export function useChatPage(characterId: string) {
  const entry = useChatEntry(characterId);
  const { session, activeSessionId, preferences } = entry;
  const history = useChatHistory(activeSessionId, session.conversationQuery.data, () =>
    turn.setStreamError('更早的消息没能加载出来')
  );
  const handoff = useChatDraftRecovery(entry, history.setEarlier);
  const branch = useConversationBranch({
    sessionId: activeSessionId,
    scope: `${entry.userScope}:${characterId}`,
    enabled: session.ready,
    onCreated: (id) => {
      handoff.clear();
      session.selectSession(id);
    },
  });
  const goBack = useChatBack(entry, branch);
  const guestChat = useHasGuestChat(); // 游客固定免费模型、无账号设置：目录与设置都不读
  const catalog = useModelCatalogQuery({ enabled: entry.enrichReady && !guestChat, characterId });
  const selectedModelId = catalog.data?.selected_model_id ?? null;
  const thinking = useModelThinking(entry.userScope, catalog.data, preferences);
  const { character, advanced } = useChatCharacter(characterId, entry);
  const thinkingOpen = !guestChat && !advanced; // 游客和大世界卡不开放思考
  const thinkingNotice = useThinkingNotice(selectedModelId, thinkingOpen && thinking.turnedOff);
  const turn = useConversationTurn({
    characterId,
    sessionId: activeSessionId,
    selectedModelId,
    firstTokenDeadlineMs: catalog.data?.catalog.first_token_deadline_ms,
    thinkingEnabled: thinkingOpen && thinking.enabled,
    persistedMessages: history.persisted,
    returnTo: session.returnTo,
    onSessionGone: handoff.abandonSession,
    goBack,
    onRestoreSendContent: handoff.restoreSendContent,
    onThinkingIgnored: thinkingNotice.onThinkingIgnored,
  });
  useBackgroundReplyHandoff({
    sessionId: activeSessionId,
    returnHref: session.returnTo,
    generating: turn.generating,
    serverBusy: turn.serverBusy,
    streaming: turn.streaming,
    readDraft: entry.readDraft,
  });
  const guard = useChatPreferenceGuard(turn.runTurn, advanced);
  const settings = useUserSettingsQuery({ enabled: entry.backgroundReady && !guestChat });
  const guestLimit = useGuestChatLimit({
    characterId,
    sessionId: activeSessionId,
    sessionReady: session.ready,
    generating: turn.generating,
    send: (content) => void guard.runTurn({ mode: 'send', content }),
  });
  const { voice, image } = useReplyMedia(entry, guestChat, !advanced, turn.setStreamError);
  const likes = useChatLikes(activeSessionId, history.setEarlier);
  const choices = useChatChoices({
    sessionId: activeSessionId,
    messages: turn.messages,
    generating: turn.generating,
    creatingBranch: branch.creating,
    editingMessage: entry.editingMessage,
    serverBusy: turn.serverBusy,
    sessionReady: session.ready,
    refreshing: session.conversationQuery.isFetching,
    querySettled: session.conversationQuery.isSuccess,
    dataUpdatedAt: session.conversationQuery.dataUpdatedAt,
    guard,
  });
  const versionStates = useTextPostprocessVersions(advanced ? NO_MESSAGES : turn.messages);
  const displayName = useUserProfileStore((state) => state.displayName);
  const viewportHeight = useVisualViewportHeight();
  useApiConnectionWarmth(entry.backgroundReady);
  useChatReturnWarmup(session.backHref, entry.backgroundReady);
  const sendContent = (content: string, openingIndex?: number) =>
    dispatchChatSend(
      {
        creating: branch.creating,
        guard,
        interceptSend: guestLimit.interceptSend,
        messages: turn.messages,
      },
      content.trim(),
      openingIndex
    );
  const continueStory = () => {
    if (!branch.creating && !guestLimit.interceptSend('')) void guard.runTurn(CONTINUE_STORY);
  };
  const handleSend = () => {
    if (sendContent(entry.readDraft())) entry.setDraft('');
  };
  return {
    entry,
    history,
    handoff,
    branch,
    goBack,
    catalog,
    thinking,
    thinkingNotice,
    character,
    turn,
    guard,
    voice,
    image,
    likes,
    choices,
    versionStates,
    displayName,
    viewportHeight,
    handleSend,
    sendContent,
    continueStory,
    advanced,
    guestChat,
    title: resolveSessionTitle(session.conversationQuery.data?.session.title, character?.name),
    characterAvatarUrl: character?.avatar_url ? lobbyImageUrl(character.avatar_url) : null,
    userAvatarUrl: settings.data?.settings.avatar_url ?? null,
  };
}

export type ChatPageModel = ReturnType<typeof useChatPage>;
