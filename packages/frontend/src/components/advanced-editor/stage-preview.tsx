'use client';

import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { advancedImageAssetId, type AdvancedCardContent, type ChatMessage } from '@miniapp/shared';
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
import { replyLook } from '@/components/advanced-chat/bubble-style';
import { useSelectedEngine } from '@/hooks/use-selected-engine';
import { conversationDetailQueryOptions, useConversationsQuery } from '@/lib/api/conversations';
import { DisplayRuleRunner, displayRuleSteps } from '@/lib/advanced-chat/display-rules';
import { useBoxSize } from '@/lib/use-box-size';
import { useWide } from '@/lib/use-wide';
import { cn } from '@/lib/utils';
import { DeviceFrame } from './device-frame';
import type { AdvancedEditorModel } from './use-advanced-editor';

const nothing = () => undefined;
const ACTIONS: AdvancedMessageActions = {
  onEdit: nothing,
  onDelete: nothing,
  onMore: nothing,
  onRegenerate: nothing,
  onContinue: nothing,
  onPickVersion: async () => false,
};
const SAMPLE = '他抬起头，看了你一眼。\n\n*灯芯轻轻跳了一下。*\n\n“坐吧。”';

/** 预览里点了没用的地方：我们自己的按钮和作者写的链接。作者的面板、引导页照常能点。 */
const DEAD =
  '.bd-topbar button, .bd-chat-input-wrap, .bd-msg-actions, .bd-user-actions, [data-msg-scope] a';
function ignoreDead(event: MouseEvent): void {
  // 电脑上画在内嵌窗口里，那里的元素不是这个窗口的 Element，不能用 instanceof
  if (!(event.target as Partial<Element>).closest?.(DEAD)) return;
  event.preventDefault();
  event.stopPropagation();
}

/** 电脑上预览用的两种屏幕；手机是最常见的 390 宽 */
const SCREENS = { phone: { width: 390, height: 780 }, desktop: { width: 1440, height: 900 } };
export type Device = keyof typeof SCREENS;

/** 画一屏预览要的内容；卡给自己的，MOD 只给它改得到的那几样，其余用示例。 */
export interface StageSource extends Pick<
  AdvancedCardContent['display'],
  'custom_css' | 'guide_html' | 'openings' | 'shortcut_commands'
> {
  title: string;
  mod_css: string;
  origin: AdvancedCardContent['display']['origin'];
  background: string;
  text_rules: AdvancedCardContent['prompt']['text_rules'];
  imageUrls: Record<string, string>;
  id: string;
  /** 卡存过之后用它最近一轮的真实对话来画，其余用开场白或示例 */
  hasChats: boolean;
}
export function cardStage({ id, card, content, imageUrls }: AdvancedEditorModel): StageSource {
  const { info, prompt, display } = content;
  return {
    custom_css: display.custom_css,
    guide_html: display.guide_html,
    openings: display.openings,
    shortcut_commands: display.shortcut_commands,
    title: info.title,
    mod_css: '',
    origin: display.origin,
    background: display.background_mobile || display.background_desktop,
    text_rules: prompt.text_rules,
    imageUrls,
    id,
    hasChats: Boolean(card),
  };
}

interface PreviewProps {
  stage: StageSource;
  show: Shown;
}

/** 手机上编辑：按这台手机的大小画。电脑上编辑：默认按手机画，可以换成电脑。 */
export function StagePreview({ device = 'phone', ...props }: PreviewProps & { device?: Device }) {
  return useWide() ? <FramedPreview {...props} device={device} /> : <ScaledPreview {...props} />;
}

const previewName = (show: Shown) => (show === 'guide' ? '引导页预览' : '对话页预览');

/**
 * 和玩家看到的是同一套组件、同样大小的一屏，画好以后整体缩小放进编辑页。
 * 不能直接画成小一圈：按屏幕宽度换样式、按屏高排版的内容会和玩家那边不一样。
 */
function ScaledPreview(props: PreviewProps) {
  const phone = usePhoneSize();
  const { box, width } = useBoxSize();
  const scale = phone.width ? width / phone.width : 0;
  return (
    <div
      ref={box}
      role="group"
      aria-label={previewName(props.show)}
      className="overflow-hidden rounded-2xl border border-border"
      style={{ height: phone.height * scale }}
    >
      {scale ? (
        <div
          className="origin-top-left"
          style={{ width: phone.width, height: phone.height, transform: `scale(${scale})` }}
        >
          <PreviewStage {...props} height={phone.height} />
        </div>
      ) : null}
    </div>
  );
}

/** 占满给它的地方，放不下就等比缩小，放得下不放大。 */
function FramedPreview({ device, ...props }: PreviewProps & { device: Device }) {
  const { box, width, height } = useBoxSize();
  const screen = SCREENS[device];
  const scale = width && height ? Math.min(1, width / screen.width, height / screen.height) : 0;
  return (
    <div ref={box} className="grid size-full min-h-0 place-items-center overflow-hidden">
      {scale ? (
        <div
          role="group"
          aria-label={previewName(props.show)}
          className="overflow-hidden rounded-[1.25rem] shadow-[0_0_0_1px_hsl(var(--border)),0_18px_50px_rgb(0_0_0/0.35)]"
        >
          <DeviceFrame title={previewName(props.show)} {...screen} scale={scale}>
            <PreviewStage {...props} height={screen.height} />
          </DeviceFrame>
        </div>
      ) : null}
    </div>
  );
}

function PreviewStage({ stage, show, height }: PreviewProps & { height: number }) {
  const [copied, setCopied] = useState<string | null>(null);
  const engine = useSelectedEngine({ worldCard: true, guestChat: false, enabled: true });
  const assetId = advancedImageAssetId(stage.background);
  const guide = show === 'guide';
  return (
    <AdvancedStage
      height={`${height}px`}
      customCss={stage.custom_css}
      modCss={stage.mod_css}
      origin={stage.origin ?? null}
      backgroundUrl={assetId ? (stage.imageUrls[assetId] ?? null) : stage.background || null}
      backLabel="预览里的返回"
      onBack={nothing}
      onClickCapture={ignoreDead}
      header={
        <AdvancedChatHeader
          title={stage.title || '未命名'}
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
            html={stage.guide_html}
            sessionId={`editor-${stage.id}`}
            hidden={false}
            copied={copied}
            sending={false}
            onCopy={setCopied}
            onDismiss={() => setCopied(null)}
            onStart={() => setCopied(null)}
          />
        ) : (
          <PreviewMessages stage={stage} />
        )
      }
      footer={
        <AdvancedComposerView
          continues={!guide}
          mods={{ count: 0, onOpen: nothing }}
          onOpenSettings={nothing}
          onOpenShortcuts={stage.shortcut_commands.length ? nothing : null}
          onOpenIntro={nothing}
          onJump={guide ? null : nothing}
          onSearch={guide ? null : nothing}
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
  );
}
type Shown = 'guide' | 'chat';

function PreviewMessages({ stage }: { stage: StageSource }) {
  const { title, origin, custom_css: css, text_rules: rules } = stage;
  const [runner] = useState(() => new DisplayRuleRunner());
  useEffect(() => () => runner.close(), [runner]);
  const context = useMemo<AdvancedDisplayContext>(
    () => ({
      title,
      look: replyLook(origin ?? null, css),
      userSteps: displayRuleSteps(rules, 'user'),
      aiSteps: displayRuleSteps(rules, 'ai'),
      runner,
      onCopy: nothing,
    }),
    [title, origin, css, rules, runner]
  );
  const [user, reply] = usePreviewTurn(stage);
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
function usePreviewTurn({ id, hasChats, openings }: StageSource): [ChatMessage, ChatMessage] {
  const sessions = useConversationsQuery(id, hasChats);
  const session = sessions.data?.sessions.find(({ message_count }) => message_count > 0);
  const detail = useQuery(conversationDetailQueryOptions(session?.id));
  const opening = openings.find(({ user, ai }) => user.trim() || ai.trim());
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
      revision: 0,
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
