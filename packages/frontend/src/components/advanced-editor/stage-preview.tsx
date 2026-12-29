'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { advancedImageAssetId, type ChatMessage } from '@miniapp/shared';
import { AdvancedChatHeader } from '@/components/advanced-chat/advanced-chat-header';
import { AdvancedGuide, CollapseGuideButton } from '@/components/advanced-chat/advanced-chat-start';
import {
  AdvancedComposerView,
  ComposerFootnote,
} from '@/components/advanced-chat/advanced-composer';
import {
  AdvancedMessage,
  type AdvancedDisplayContext,
  type AdvancedMessageActions,
} from '@/components/advanced-chat/advanced-message';
import {
  MESSAGE_LIST_CLASS,
  MESSAGE_ROW_CLASS,
} from '@/components/advanced-chat/advanced-message-row';
import { AdvancedStage } from '@/components/advanced-chat/advanced-stage';
import { useSelectedEngine } from '@/hooks/use-selected-engine';
import { conversationDetailQueryOptions, useConversationsQuery } from '@/lib/api/conversations';
import { DisplayRuleRunner, displayRuleSteps } from '@/lib/advanced-chat/display-rules';
import { cn } from '@/lib/utils';
import type { AdvancedEditorModel } from './use-advanced-editor';

const nothing = () => undefined;
const ACTIONS: AdvancedMessageActions = {
  onEdit: nothing,
  onDelete: nothing,
  onMore: nothing,
  onRegenerate: nothing,
  onContinue: nothing,
};
const SAMPLE = '他抬起头，看了你一眼。\n\n*灯芯轻轻跳了一下。*\n\n“坐吧。”';

/** 预览里点了没用的地方：我们自己的按钮和作者写的链接。作者的面板、引导页照常能点。 */
const DEAD =
  '.bd-topbar button, .bd-chat-input-wrap, .bd-msg-actions, .bd-user-actions, [data-msg-scope] a';
function ignoreDead(event: MouseEvent): void {
  if (!(event.target instanceof Element) || !event.target.closest(DEAD)) return;
  event.preventDefault();
  event.stopPropagation();
}

/**
 * 和玩家看到的是同一套组件、同样大小的一屏，画好以后整体缩小放进编辑页。
 * 不能直接画成小一圈：按屏幕宽度换样式、按屏高排版的内容会和玩家那边不一样。
 */
export function StagePreview({
  editor,
  show,
  css = editor.content.display.custom_css,
}: {
  editor: AdvancedEditorModel;
  show: Shown;
  /** 还没换上的美化，先画出来检查 */
  css?: string;
}) {
  const { info, display } = editor.content;
  const phone = usePhoneSize();
  const { box, width } = useBoxWidth();
  const [copied, setCopied] = useState<string | null>(null);
  const engine = useSelectedEngine({ characterId: editor.id, guestChat: false, enabled: true });
  const background = display.background_mobile || display.background_desktop;
  const assetId = advancedImageAssetId(background);
  const scale = phone.width ? width / phone.width : 0;
  const guide = show === 'guide';
  return (
    <div
      ref={box}
      role="group"
      aria-label={guide ? '引导页预览' : '对话页预览'}
      className="overflow-hidden rounded-2xl border border-border"
      style={{ height: phone.height * scale }}
    >
      {scale ? (
        <div
          className="origin-top-left"
          style={{ width: phone.width, height: phone.height, transform: `scale(${scale})` }}
        >
          <AdvancedStage
            height={`${phone.height}px`}
            customCss={css}
            backgroundUrl={assetId ? (editor.imageUrls[assetId] ?? null) : background || null}
            backLabel="预览里的返回"
            onBack={nothing}
            onClickCapture={ignoreDead}
            header={
              <AdvancedChatHeader
                title={info.title || '未命名'}
                engineLabel={engine.label}
                leftSlot={guide ? <CollapseGuideButton onCollapse={nothing} /> : null}
                onOpenEngine={nothing}
                onNewConversation={nothing}
                onOpenHistory={nothing}
              />
            }
            content={
              guide ? (
                <AdvancedGuide
                  html={display.guide_html}
                  sessionId={`editor-${editor.id}`}
                  hidden={false}
                  copied={copied}
                  sending={false}
                  onCopy={setCopied}
                  onDismiss={() => setCopied(null)}
                  onStart={() => setCopied(null)}
                />
              ) : (
                <PreviewMessages editor={editor} />
              )
            }
            footer={
              <AdvancedComposerView
                continues={!guide}
                onOpenSettings={nothing}
                onOpenShortcuts={display.shortcut_commands.length ? nothing : null}
                onOpenIntro={nothing}
                input={{ value: '', readOnly: true, tabIndex: -1 }}
                action={{
                  generating: false,
                  cancelling: false,
                  disabled: false,
                  canSend: !guide,
                  onSend: nothing,
                  onStop: nothing,
                }}
                footnote={<ComposerFootnote length={0} started={!guide} credits={engine.credits} />}
              />
            }
          />
        </div>
      ) : null}
    </div>
  );
}
type Shown = 'guide' | 'chat';

function PreviewMessages({ editor }: { editor: AdvancedEditorModel }) {
  const { info, prompt } = editor.content;
  const [runner] = useState(() => new DisplayRuleRunner());
  useEffect(() => () => runner.close(), [runner]);
  const context = useMemo<AdvancedDisplayContext>(
    () => ({
      title: info.title,
      userSteps: displayRuleSteps(prompt.text_rules, 'user'),
      aiSteps: displayRuleSteps(prompt.text_rules, 'ai'),
      runner,
      onCopy: nothing,
    }),
    [info.title, prompt.text_rules, runner]
  );
  const [user, reply] = usePreviewTurn(editor);
  const row = (children: ReactNode) => <div className={MESSAGE_ROW_CLASS}>{children}</div>;
  const shared = { editable: true, context, actions: ACTIONS };
  return (
    // 内容不满一屏时手指还要能带着整个编辑页滚动
    <div className={cn(MESSAGE_LIST_CLASS, 'overscroll-auto')}>
      <div>
        {row(<AdvancedMessage {...shared} message={user} canBranch={false} canRegenerate={null} />)}
        {row(<AdvancedMessage {...shared} message={reply} canBranch canRegenerate />)}
      </div>
    </div>
  );
}

/** 有试聊就用最近一轮的真实对话，作者写的面板有没有出来一眼就知道；没有才用开场白和示例。 */
function usePreviewTurn(editor: AdvancedEditorModel): [ChatMessage, ChatMessage] {
  const sessions = useConversationsQuery(editor.id, Boolean(editor.card));
  const session = sessions.data?.sessions.find(({ message_count }) => message_count > 0);
  const detail = useQuery(conversationDetailQueryOptions(session?.id));
  const opening = editor.content.display.openings.find(({ user, ai }) => user.trim() || ai.trim());
  const [openedAt] = useState(() => new Date().toISOString());
  return useMemo(() => {
    const messages = detail.data?.messages ?? [];
    const last = messages
      .filter(
        ({ role, status, content }) =>
          role === 'assistant' && status === 'complete' && content.trim() !== ''
      )
      .at(-1);
    const asked = messages
      .filter(({ role, turn_index }) => role === 'user' && turn_index === last?.turn_index)
      .at(-1);
    if (last && asked) return [asked, last];
    const sample = (role: ChatMessage['role'], content: string): ChatMessage => ({
      id: `preview-${role}`,
      session_id: '',
      turn_index: 1,
      role,
      revision: 1,
      content,
      status: 'complete',
      error_code: null,
      finish_reason: null,
      model_id: null,
      created_at: openedAt,
    });
    return [
      sample('user', opening?.user.trim() ? opening.user : '你好'),
      sample('assistant', opening?.ai.trim() ? opening.ai : SAMPLE),
    ];
  }, [detail.data, opening, openedAt]);
}

/** 这台手机上对话页有多大 */
function usePhoneSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const read = () =>
      setSize((now) => {
        const width = document.documentElement.clientWidth;
        const height = window.innerHeight;
        // 键盘弹起时窗口会变矮，预览不跟着缩
        return width === now.width && height <= now.height ? now : { width, height };
      });
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, []);
  return size;
}

function useBoxWidth() {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const box = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!node) return;
    observer.current = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.current.observe(node);
  }, []);
  return { box, width };
}
