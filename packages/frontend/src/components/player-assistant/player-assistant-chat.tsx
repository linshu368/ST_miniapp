'use client';

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import DOMPurify, { type Config as SanitizeConfig } from 'dompurify';
import { LoaderCircle, SendHorizontal, Square, Trash2 } from 'lucide-react';
import { Converter } from 'showdown';
import {
  PLAYER_ASSISTANT_DEFAULT_WELCOME,
  partitionPlayerAssistantMessagesByTime,
  type PlayerAssistantPageContext,
} from '@miniapp/shared';
import { streamPlayerAssistantChat } from '@/lib/api/player-assistant';
import { resolveManualRelativePath } from '@/components/creator-assistant/route-scope';
import {
  usePlayerAssistantStore,
  type PlayerAssistantUiMessage,
} from '@/stores/player-assistant-store';
import { PlayerAssistantHandoff, stripPlayerHandoffMarker } from './player-assistant-handoff';
import {
  QUICK_PROMPTS_BY_PAGE,
  formatStageDividerLabel,
  preparePlayerAssistantChatPayload,
} from './session-window';

const replyConverter = new Converter({
  simpleLineBreaks: true,
  strikethrough: true,
  literalMidWordUnderscores: true,
  ghCodeBlocks: true,
});

const REPLY_SANITIZE: SanitizeConfig = {
  ALLOWED_TAGS: [
    'p',
    'br',
    'strong',
    'em',
    'code',
    'pre',
    'blockquote',
    'ul',
    'ol',
    'li',
    'a',
    'h3',
    'h4',
  ],
  ALLOWED_ATTR: ['href'],
};

function PlayerReplyHtml({
  content,
  onOpenDoc,
}: {
  content: string;
  onOpenDoc: (docPath: string, title?: string) => void;
}) {
  const html = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const cleaned = stripPlayerHandoffMarker(content);
    return DOMPurify.sanitize(replyConverter.makeHtml(cleaned), REPLY_SANITIZE);
  }, [content]);

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement | null)?.closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    const resolved = resolveManualRelativePath('README.md', href);
    if (resolved && resolved.endsWith('.md')) {
      e.preventDefault();
      onOpenDoc(resolved, anchor.textContent ?? undefined);
    }
  };

  return (
    <div
      onClick={onClick}
      className="text-[13px] leading-6 text-foreground [&_a]:font-semibold [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_code]:rounded [&_code]:bg-background/70 [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[12px] [&_li]:my-0.5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-4"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function ChatConfigSyncBanner({
  syncEnabled,
  onToggle,
}: {
  syncEnabled: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="mx-4 mt-2 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-border bg-secondary/45 px-3 py-1.5 text-[11px]">
      <span className="truncate text-muted-foreground">
        {syncEnabled
          ? '✓ 已同步当前对话配置（仅读档位与开关，不看聊天正文）'
          : '已暂停同步当前对话配置'}
      </span>
      <button
        type="button"
        onClick={onToggle}
        className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[10.5px] font-medium text-primary"
      >
        {syncEnabled ? '关闭' : '开启'}
      </button>
    </div>
  );
}

function PlayerMessageList({
  scrollRef,
  welcomeMessage,
  chips,
  messages,
  currentStageMessages,
  streaming,
  error,
  activeContext,
  alreadySubmittedCurrentTurn,
  onTransferred,
  onGoSupport,
  onAsk,
  onOpenDoc,
}: {
  scrollRef: RefObject<HTMLDivElement>;
  welcomeMessage?: string;
  chips: { label: string; text: string }[];
  messages: PlayerAssistantUiMessage[];
  currentStageMessages: PlayerAssistantUiMessage[];
  streaming: boolean;
  error: string;
  activeContext: PlayerAssistantPageContext | undefined;
  alreadySubmittedCurrentTurn: boolean;
  onTransferred: (messageId: string) => void;
  onGoSupport: () => void;
  onAsk: (text: string) => void;
  onOpenDoc: (docPath: string, title?: string) => void;
}) {
  const nowMs = Date.now();

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
      <div className="rounded-2xl rounded-tl-sm bg-secondary/75 px-3.5 py-3 text-[13px] leading-6 text-foreground">
        <p>{welcomeMessage || PLAYER_ASSISTANT_DEFAULT_WELCOME}</p>
        {messages.length === 0 ? (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {chips.map((chip) => (
              <button
                key={chip.label}
                type="button"
                disabled={streaming}
                onClick={() => onAsk(chip.text)}
                className="rounded-full border border-border bg-background px-2.5 py-1 text-[11.5px] text-foreground transition-colors active:bg-primary/15"
              >
                {chip.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {messages.map((msg, idx) => {
        const prevTs = idx > 0 ? (messages[idx - 1]?.createdAt ?? null) : null;
        const divider = formatStageDividerLabel(prevTs, msg.createdAt, nowMs);
        return (
          <Fragment key={msg.id}>
            {divider ? (
              <div className="flex items-center justify-center py-1">
                <span className="rounded-full bg-secondary/70 px-2.5 py-0.5 text-[10.5px] text-muted-foreground">
                  {divider}
                </span>
              </div>
            ) : null}
            {msg.role === 'user' ? (
              <div className="flex justify-end">
                <div className="max-w-[84%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-primary px-3.5 py-2.5 text-[13px] leading-6 text-primary-foreground">
                  {msg.content}
                </div>
              </div>
            ) : (
              <div className="flex justify-start">
                <div className="max-w-[92%] rounded-2xl rounded-tl-sm bg-secondary/75 px-3.5 py-2.5">
                  {stripPlayerHandoffMarker(msg.content) ? (
                    <PlayerReplyHtml content={msg.content} onOpenDoc={onOpenDoc} />
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <LoaderCircle className="size-3.5 animate-spin" />
                      正在翻游玩手册为你整理答案…
                    </span>
                  )}
                </div>
              </div>
            )}
          </Fragment>
        );
      })}

      <PlayerAssistantHandoff
        messages={currentStageMessages}
        streaming={streaming}
        pageContext={activeContext}
        alreadySubmittedCurrentTurn={alreadySubmittedCurrentTurn}
        onTransferred={onTransferred}
        onGoSupport={onGoSupport}
      />

      {error ? (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function usePlayerChatSession(activeContext: PlayerAssistantPageContext | undefined) {
  const messages = usePlayerAssistantStore((s) => s.messages);
  const setMessages = usePlayerAssistantStore((s) => s.setMessages);
  const persistCurrentMessages = usePlayerAssistantStore((s) => s.persistCurrentMessages);
  const lastHandoffMessageId = usePlayerAssistantStore((s) => s.lastHandoffMessageId);
  const markHandoffSubmitted = usePlayerAssistantStore((s) => s.markHandoffSubmitted);
  const clearMessages = usePlayerAssistantStore((s) => s.clearMessages);

  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const scrollBottom = () => {
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    });
  };

  useEffect(() => {
    if (usePlayerAssistantStore.getState().messages.length > 0) scrollBottom();
  }, []);

  const stopStreaming = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const sendQuestion = async (rawText: string) => {
    const question = rawText.trim();
    if (!question || streaming) return;
    setError('');
    setInput('');

    const now = Date.now();
    const userMsg: PlayerAssistantUiMessage = {
      id: `u-${now}`,
      role: 'user',
      content: question,
      createdAt: now,
    };
    const assistantId = `a-${now + 1}`;
    const currentMessages = usePlayerAssistantStore.getState().messages;
    const requestBody = preparePlayerAssistantChatPayload(
      [...currentMessages, userMsg],
      activeContext,
      now
    );

    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: 'assistant', content: '', createdAt: now + 1 },
    ]);
    persistCurrentMessages();
    setStreaming(true);
    scrollBottom();

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamPlayerAssistantChat({
        body: requestBody,
        signal: controller.signal,
        onText: (text) => {
          setMessages((prev) =>
            prev.map((item) => (item.id === assistantId ? { ...item, content: text } : item))
          );
          scrollBottom();
        },
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'AI玩法助手暂时没能回复，请重试。');
      }
    } finally {
      setMessages((prev) =>
        prev.filter((item) => item.id !== assistantId || item.content.trim().length > 0)
      );
      persistCurrentMessages();
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
    }
  };

  const clear = () => {
    clearMessages();
    setError('');
  };

  const currentStageMessages = partitionPlayerAssistantMessagesByTime(messages).currentStage;
  const latestStageMsgId =
    [...currentStageMessages].reverse().find((m) => m.content.trim().length > 0)?.id ?? null;

  return {
    messages,
    currentStageMessages,
    input,
    setInput,
    streaming,
    error,
    alreadySubmittedCurrentTurn: Boolean(
      latestStageMsgId && lastHandoffMessageId === latestStageMsgId
    ),
    markHandoffSubmitted,
    scrollRef,
    sendQuestion,
    stopStreaming,
    clear,
  };
}

export function PlayerAssistantChat({
  welcomeMessage,
  effectiveContext,
  onOpenDoc,
  onGoSupport,
}: {
  welcomeMessage?: string;
  effectiveContext: PlayerAssistantPageContext;
  onOpenDoc: (docPath: string, title?: string) => void;
  onGoSupport: () => void;
}) {
  const [syncEnabled, setSyncEnabled] = useState(true);
  const isChatPage = effectiveContext.page === 'chat';
  const activeContext: PlayerAssistantPageContext | undefined =
    isChatPage && !syncEnabled
      ? { page: effectiveContext.page, pathname: effectiveContext.pathname }
      : effectiveContext;

  const chat = usePlayerChatSession(activeContext);
  const chips = QUICK_PROMPTS_BY_PAGE[effectiveContext.page];

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void chat.sendQuestion(chat.input);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {isChatPage ? (
        <ChatConfigSyncBanner
          syncEnabled={syncEnabled}
          onToggle={() => setSyncEnabled((prev) => !prev)}
        />
      ) : null}

      <PlayerMessageList
        scrollRef={chat.scrollRef}
        welcomeMessage={welcomeMessage}
        chips={chips}
        messages={chat.messages}
        currentStageMessages={chat.currentStageMessages}
        streaming={chat.streaming}
        error={chat.error}
        activeContext={activeContext}
        alreadySubmittedCurrentTurn={chat.alreadySubmittedCurrentTurn}
        onTransferred={chat.markHandoffSubmitted}
        onGoSupport={onGoSupport}
        onAsk={(text) => void chat.sendQuestion(text)}
        onOpenDoc={onOpenDoc}
      />

      <div className="shrink-0 border-t border-border bg-popover px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2">
        {chat.messages.length > 0 && !chat.streaming ? (
          <div className="mb-1.5 flex justify-end">
            <button
              type="button"
              onClick={chat.clear}
              className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              <Trash2 className="size-3" aria-hidden />
              清空对话
            </button>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={chat.input}
            onChange={(e) => chat.setInput(e.target.value)}
            maxLength={2000}
            placeholder="问聊天调教、工具箱、引擎档位、免费畅聊或星尘…"
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-input bg-background px-3.5 text-[14px] text-foreground outline-none placeholder:text-xs placeholder:text-muted-foreground focus:border-primary/60"
          />
          {chat.streaming ? (
            <button
              type="button"
              aria-label="停止回复"
              onClick={chat.stopStreaming}
              className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary text-foreground"
            >
              <Square className="size-4" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="发送问题"
              disabled={!chat.input.trim()}
              className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-40"
            >
              <SendHorizontal className="size-4" />
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
