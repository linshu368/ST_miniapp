'use client';

import { useMemo, useRef, useState, type FormEvent, type MouseEvent, type RefObject } from 'react';
import Link from 'next/link';
import DOMPurify, { type Config as SanitizeConfig } from 'dompurify';
import { LoaderCircle, SendHorizontal, Square, Trash2 } from 'lucide-react';
import { Converter } from 'showdown';
import {
  CREATOR_ASSISTANT_DEFAULT_WELCOME,
  CREATOR_ASSISTANT_MAX_HISTORY_MESSAGES,
  CREATOR_ASSISTANT_MAX_MESSAGE_CHARS,
  type CreatorAssistantChatMessage,
  type CreatorAssistantPageContext,
  type CreatorAssistantPageKind,
} from '@miniapp/shared';
import { streamCreatorAssistantChat } from '@/lib/api/creator-assistant';
import { useCreatorAssistantContextStore } from '@/stores/creator-assistant-context-store';
import { resolveManualRelativePath } from './route-scope';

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

const QUICK_PROMPTS_EDITOR = [
  {
    label: '查我现在还缺啥',
    text: '帮我看一下我当前编辑页还缺什么，为什么发不了或有没有哪里报错？',
  },
  { label: '状态栏开局值报错', text: '状态栏的开局值老报错怎么改？能举几个例子吗？' },
  { label: '公开卡 6 折怎么算', text: '自己聊自己的角色卡怎么才能打 6 折？和 VIP 叠加吗？' },
  { label: '预设破甲怎么用', text: '预设里的破甲是什么意思？官方模板和自己写怎么选？' },
];

const QUICK_PROMPTS_GENERAL = [
  { label: '40% 收益怎么算', text: '他人用我的角色卡，40% 星尘奖励具体怎么算、发到哪里？' },
  { label: '公开卡 6 折怎么算', text: '自己聊自己的角色卡怎么才能打 6 折？和 VIP 叠加吗？' },
  { label: '状态栏怎么配最快', text: '新手怎么最快配好一个不会报错的状态栏？' },
  { label: '免费试聊怎么用', text: '角色卡试聊免费吗？8 轮满了我还能继续试吗？' },
];

/** 大世界卡和 MOD 页：助手只知道在哪一页，不读内容 */
const WORLD_QUESTIONS = [
  { label: '大世界卡和纯文本卡区别', text: '大世界卡和纯文本卡有什么区别？' },
  { label: '能导入哪些文件', text: '能导入哪些格式的现成角色卡？' },
  { label: '世界书怎么用', text: '世界书是什么？关键词触发是怎么回事？' },
  { label: '发布还缺什么', text: '大世界卡发布前必须填哪几项？' },
];
const MOD_QUESTIONS = [
  { label: 'MOD 是什么', text: 'MOD 是什么？会改掉原来的角色卡吗？' },
  { label: '三个提示词框的区别', text: '系统提示词、前置提示词、后置提示词有什么区别？' },
  { label: '私有和公开', text: 'MOD 的私有和公开有什么区别？' },
  { label: '字数上限', text: 'MOD 最多能写多少字？' },
];
export function assistantPageTopic(page: CreatorAssistantPageKind): 'world' | 'mod' | null {
  if (page === 'advanced_editor' || page === 'advanced_import') return 'world';
  return page === 'mod_market' || page === 'mod_editor' ? 'mod' : null;
}

interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

function AssistantReplyHtml({
  content,
  onOpenDoc,
}: {
  content: string;
  onOpenDoc: (docPath: string, title?: string) => void;
}) {
  const html = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return DOMPurify.sanitize(replyConverter.makeHtml(content), REPLY_SANITIZE);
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

function AssistantContextBanner({
  syncEnabled,
  hasDraftContext,
  onToggle,
}: {
  syncEnabled: boolean;
  hasDraftContext: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="mx-4 mt-2 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-border bg-secondary/45 px-3 py-1.5 text-[11px]">
      <span className="truncate text-muted-foreground">
        {syncEnabled
          ? hasDraftContext
            ? '✓ 已同步当前编辑页草稿（可直接问缺项或报错）'
            : '✓ 已同步当前所在页面上下文'
          : '已暂停读取当前页面内容'}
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

function AssistantMessageList({
  scrollRef,
  welcomeMessage,
  chips,
  messages,
  streaming,
  error,
  onAsk,
  onOpenDoc,
}: {
  scrollRef: RefObject<HTMLDivElement>;
  welcomeMessage?: string;
  chips: { label: string; text: string }[];
  messages: UiMessage[];
  streaming: boolean;
  error: string;
  onAsk: (text: string) => void;
  onOpenDoc: (docPath: string, title?: string) => void;
}) {
  return (
    <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
      <div className="rounded-2xl rounded-tl-sm bg-secondary/75 px-3.5 py-3 text-[13px] leading-6 text-foreground">
        <p>{welcomeMessage || CREATOR_ASSISTANT_DEFAULT_WELCOME}</p>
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
              {msg.content ? (
                <AssistantReplyHtml content={msg.content} onOpenDoc={onOpenDoc} />
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <LoaderCircle className="size-3.5 animate-spin" />
                  正在看手册和当前页面…
                </span>
              )}
            </div>
          </div>
        )
      )}

      {error ? (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function AssistantChatComposer({
  placeholder,
  escalationNotice,
  input,
  streaming,
  canClear,
  onInputChange,
  onSubmit,
  onStop,
  onClear,
  onCloseDrawer,
}: {
  placeholder: string;
  escalationNotice?: string;
  input: string;
  streaming: boolean;
  canClear: boolean;
  onInputChange: (val: string) => void;
  onSubmit: (e: FormEvent) => void;
  onStop: () => void;
  onClear: () => void;
  onCloseDrawer: () => void;
}) {
  return (
    <div className="shrink-0 border-t border-border bg-popover px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2">
      <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="truncate">
          {escalationNotice || '写卡助手只解答疑惑；Bug 或产品建议请去 '}
          <Link
            href="/profile/support"
            onClick={onCloseDrawer}
            className="ml-1 font-medium text-primary underline underline-offset-2"
          >
            旧客服系统
          </Link>
        </span>
        {canClear ? (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <Trash2 className="size-3" />
            清空
          </button>
        ) : null}
      </div>

      <form onSubmit={onSubmit} className="flex items-center gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          maxLength={2000}
          placeholder={placeholder}
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-input bg-background px-3.5 text-[14px] text-foreground outline-none placeholder:text-xs placeholder:text-muted-foreground focus:border-primary/60"
        />
        {streaming ? (
          <button
            type="button"
            aria-label="停止回复"
            onClick={onStop}
            className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary text-foreground"
          >
            <Square className="size-4" />
          </button>
        ) : (
          <button
            type="submit"
            aria-label="发送问题"
            disabled={!input.trim()}
            className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-40"
          >
            <SendHorizontal className="size-4" />
          </button>
        )}
      </form>
    </div>
  );
}

function useAssistantChatSession(
  syncEnabled: boolean,
  effectiveContext: CreatorAssistantPageContext | undefined
) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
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

    const userMsg: UiMessage = { id: `u-${Date.now()}`, role: 'user', content: question };
    const assistantId = `a-${Date.now() + 1}`;
    const rawHistory = [...messages, userMsg].slice(-CREATOR_ASSISTANT_MAX_HISTORY_MESSAGES);
    const alignedHistory =
      rawHistory.length > 1 && rawHistory[0]?.role === 'assistant'
        ? rawHistory.slice(1)
        : rawHistory;
    const history: CreatorAssistantChatMessage[] = alignedHistory.map((m) => ({
      role: m.role,
      content: m.content.slice(0, CREATOR_ASSISTANT_MAX_MESSAGE_CHARS),
    }));

    setMessages((prev) => [...prev, userMsg, { id: assistantId, role: 'assistant', content: '' }]);
    setStreaming(true);
    scrollBottom();

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamCreatorAssistantChat({
        body: {
          messages: history,
          ...(syncEnabled && effectiveContext ? { pageContext: effectiveContext } : {}),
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
        setError(err instanceof Error ? err.message : '写卡助手暂时没能回复，请重试。');
        setMessages((prev) =>
          prev.filter((item) => item.id !== assistantId || item.content.trim().length > 0)
        );
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
    }
  };

  const clear = () => {
    setMessages([]);
    setError('');
  };

  return {
    messages,
    input,
    setInput,
    streaming,
    error,
    scrollRef,
    sendQuestion,
    stopStreaming,
    clear,
  };
}

export function CreatorAssistantChat({
  welcomeMessage,
  escalationNotice,
  effectiveContext,
  onOpenDoc,
  onCloseDrawer,
}: {
  welcomeMessage?: string;
  escalationNotice?: string;
  effectiveContext: CreatorAssistantPageContext | undefined;
  onOpenDoc: (docPath: string, title?: string) => void;
  onCloseDrawer: () => void;
}) {
  const syncEnabled = useCreatorAssistantContextStore((s) => s.syncEnabled);
  const setSyncEnabled = useCreatorAssistantContextStore((s) => s.setSyncEnabled);
  const chat = useAssistantChatSession(syncEnabled, effectiveContext);
  const hasDraftContext = Boolean(effectiveContext?.draft);
  const topic = effectiveContext ? assistantPageTopic(effectiveContext.page) : null;
  const chips =
    topic === 'world'
      ? WORLD_QUESTIONS
      : topic === 'mod'
        ? MOD_QUESTIONS
        : hasDraftContext
          ? QUICK_PROMPTS_EDITOR
          : QUICK_PROMPTS_GENERAL;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {effectiveContext && !topic ? (
        <AssistantContextBanner
          syncEnabled={syncEnabled}
          hasDraftContext={hasDraftContext}
          onToggle={() => setSyncEnabled(!syncEnabled)}
        />
      ) : null}

      <AssistantMessageList
        scrollRef={chat.scrollRef}
        welcomeMessage={welcomeMessage}
        chips={chips}
        messages={chat.messages}
        streaming={chat.streaming}
        error={chat.error}
        onAsk={(text) => void chat.sendQuestion(text)}
        onOpenDoc={onOpenDoc}
      />

      <AssistantChatComposer
        placeholder={
          topic === 'world'
            ? '直接问大世界卡的问题…'
            : topic === 'mod'
              ? '直接问 MOD 的问题…'
              : '直接问写卡、状态栏、收益或试聊问题…'
        }
        escalationNotice={escalationNotice}
        input={chat.input}
        streaming={chat.streaming}
        canClear={chat.messages.length > 0 && !chat.streaming}
        onInputChange={chat.setInput}
        onSubmit={(e) => {
          e.preventDefault();
          void chat.sendQuestion(chat.input);
        }}
        onStop={chat.stopStreaming}
        onClear={chat.clear}
        onCloseDrawer={onCloseDrawer}
      />
    </div>
  );
}
