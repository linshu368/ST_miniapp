'use client';

import {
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
  type PlayerAssistantChatMessage,
  type PlayerAssistantPageContext,
  type PlayerAssistantPageKind,
} from '@miniapp/shared';
import { streamPlayerAssistantChat } from '@/lib/api/player-assistant';
import { resolveManualRelativePath } from '@/components/creator-assistant/route-scope';
import {
  usePlayerAssistantStore,
  type PlayerAssistantUiMessage,
} from '@/stores/player-assistant-store';
import { PlayerAssistantHandoff, stripPlayerHandoffMarker } from './player-assistant-handoff';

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

const QUICK_PROMPTS_BY_PAGE: Record<PlayerAssistantPageKind, { label: string; text: string }[]> = {
  chat: [
    {
      label: '怎么让模型更听话',
      text: '怎么写自定义指令、补充设定和我的人设，角色才会更听话、不跑偏？',
    },
    {
      label: '聊崩/复读怎么救',
      text: '角色聊崩了、OOC 或者开始复读，有什么最稳的急救办法？',
    },
    {
      label: '引擎档位怎么选',
      text: '畅聊、轻量、标准、旗舰几个引擎档位有什么区别？该怎么选？',
    },
    {
      label: '记忆栏与状态栏',
      text: '状态栏、记忆栏和长期记忆分别是干嘛的？怎么配合用最稳？',
    },
  ],
  chats: [
    {
      label: '会话分组与置顶',
      text: '对话太多怎么用文件夹分组和置顶管理？删文件夹会删聊天记录吗？',
    },
    {
      label: '分支存档怎么用',
      text: '想同一段剧情走不同结局，怎么用分支功能多线存档？',
    },
    {
      label: '聊几百轮会忘吗',
      text: '同一个角色聊很久会忘事吗？长期记忆和记忆栏怎么配合保鲜？',
    },
    {
      label: '聊崩了怎么急救',
      text: '角色聊着聊着 OOC 或复读了，怎么快速把剧情救回来？',
    },
  ],
  lobby: [
    {
      label: '新手怎么快速上手',
      text: '刚来秘境，怎么快速挑到喜欢的角色，并把对话聊出沉浸感？',
    },
    {
      label: '免费畅聊怎么用',
      text: '免费畅聊福利怎么领、什么时候能用，额度用完后会怎样？',
    },
    {
      label: '星尘与 VIP 区别',
      text: '星尘和 VIP 分别有什么用？平时怎么领免费星尘？',
    },
    {
      label: '许愿池与图文区',
      text: '大厅里的许愿池、秘境文库和图文广场都是干嘛的？',
    },
  ],
  profile: [
    {
      label: 'VIP 权益有哪些',
      text: 'VIP 有哪些具体权益？免费畅聊和星尘折扣怎么生效？',
    },
    {
      label: '怎么领免费星尘',
      text: '平时有哪些方式可以领免费星尘或畅聊福利？',
    },
    {
      label: '对话效果怎么调',
      text: '想让角色回复更合胃口，自定义、人设和补充设定怎么配合？',
    },
    {
      label: '免费畅聊规则',
      text: '免费畅聊怎么获得、什么时候开放，额度用完会自动切付费吗？',
    },
  ],
  support: [
    {
      label: '怎么让模型更听话',
      text: '怎么写自定义指令、补充设定和我的人设，角色才会更听话、不跑偏？',
    },
    {
      label: '聊崩/复读怎么救',
      text: '角色聊崩了、OOC 或者开始复读，有什么最稳的急救办法？',
    },
    {
      label: '免费畅聊怎么用',
      text: '免费畅聊怎么获得、什么时候开放，额度用完会自动切付费吗？',
    },
    {
      label: '星尘与 VIP 权益',
      text: '星尘和 VIP 分别有什么用？平时怎么领免费星尘？',
    },
  ],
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
  streaming: boolean;
  error: string;
  activeContext: PlayerAssistantPageContext | undefined;
  alreadySubmittedCurrentTurn: boolean;
  onTransferred: (messageCount: number) => void;
  onGoSupport: () => void;
  onAsk: (text: string) => void;
  onOpenDoc: (docPath: string, title?: string) => void;
}) {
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

      {messages.map((msg) =>
        msg.role === 'user' ? (
          <div key={msg.id} className="flex justify-end">
            <div className="max-w-[84%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-primary px-3.5 py-2.5 text-[13px] leading-6 text-primary-foreground">
              {msg.content}
            </div>
          </div>
        ) : (
          <div key={msg.id} className="flex justify-start">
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
        )
      )}

      <PlayerAssistantHandoff
        messages={messages}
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
  const lastHandoffAtMessageCount = usePlayerAssistantStore((s) => s.lastHandoffAtMessageCount);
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

    const userMsg: PlayerAssistantUiMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: question,
    };
    const assistantId = `a-${Date.now() + 1}`;
    const currentMessages = usePlayerAssistantStore.getState().messages;
    const history: PlayerAssistantChatMessage[] = [...currentMessages, userMsg]
      .map((m) => ({
        role: m.role,
        content: stripPlayerHandoffMarker(m.content).trim().slice(0, 8000),
      }))
      .filter((m) => m.content.length > 0)
      .slice(-20);

    setMessages((prev) => [...prev, userMsg, { id: assistantId, role: 'assistant', content: '' }]);
    setStreaming(true);
    scrollBottom();

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamPlayerAssistantChat({
        body: {
          messages: history,
          ...(activeContext ? { pageContext: activeContext } : {}),
        },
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
      setMessages((prev) =>
        prev.filter((item) => item.id !== assistantId || item.content.trim().length > 0)
      );
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
    }
  };

  const clear = () => {
    clearMessages();
    setError('');
  };

  return {
    messages,
    input,
    setInput,
    streaming,
    error,
    alreadySubmittedCurrentTurn:
      lastHandoffAtMessageCount !== null && lastHandoffAtMessageCount === messages.length,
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
