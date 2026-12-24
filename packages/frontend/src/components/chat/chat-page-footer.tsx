'use client';

import dynamic from 'next/dynamic';
import { memo, useCallback, useMemo, type ReactNode } from 'react';
import type { ChatMessage, MediaBillingPreview, ReplyImageState } from '@miniapp/shared';
import type { ChatPageModel } from '@/hooks/use-chat-page';
import { customVoicePath } from '@/lib/chat-entry';
import { useImageIntro } from '@/hooks/use-chat-image-intro';
import { ChatDrawButton, ChatDrawInvite, ChatReplyImageSlot } from './chat-message-image';
import { ChatMessageLikeButton } from './chat-message-like-button';
import {
  canBranchFromMessage,
  canLikeMessage,
  getChatReplyPresentation,
} from './chat-reply-presentation';
import { ChatRegenerateButton } from './chat-regenerate-button';

const ChatMessageVoiceFooter = dynamic(
  () => import('./chat-message-voice').then((m) => m.ChatMessageVoiceFooter),
  {
    ssr: false,
    loading: () => (
      <span
        role="status"
        className="inline-flex min-h-11 items-center text-[11px] text-muted-foreground"
      >
        回复工具加载中
      </span>
    ),
  }
);

/**
 * 构造稳定引用的消息底部渲染函数：
 * 依赖项不含 t.messages / t.streaming / lastMessageId / canRegenerate / regenerateDisabled，
 * 重生成状态由 ChatMessageList 仅对最后一条气泡按原始 boolean 传入，
 * 保证点发送、SSE start、done 与详情刷新期间所有历史气泡 0 重渲染。
 */
export function useChatMessageRenderFooter(
  m: ChatPageModel,
  pure: boolean,
  onRegenerate: () => void
) {
  const { entry: e, branch, voice, image, likes, characterAvatarUrl } = m;

  return useCallback(
    (
      message: ChatMessage,
      tools: ReactNode,
      editAction: ReactNode,
      regenerate?: { show: boolean; disabled: boolean }
    ) => {
      const showRegenerate = Boolean(regenerate?.show);
      const regenerateDisabled = Boolean(regenerate?.disabled);
      const imageProps = {
        imageState: image.byMessage.get(message.id),
        imageNextBilling: image.billing,
        onViewImage: image.view,
        onReloadImage: image.reload,
      };
      if (pure) {
        return (
          <ChatPagePureFooter
            {...imageProps}
            message={message}
            showRegenerate={showRegenerate}
            regenerateDisabled={regenerateDisabled}
            onRegenerate={onRegenerate}
          />
        );
      }
      return (
        <ChatPageFooter
          {...imageProps}
          canDraw={image.canDraw}
          drawSubmitting={image.submitting.has(message.id)}
          onDraw={image.draw}
          coverUrl={characterAvatarUrl}
          message={message}
          tools={tools}
          editAction={editAction}
          activeSessionId={e.activeSessionId}
          characterId={e.characterId}
          returnTo={e.session.returnTo}
          showRegenerate={showRegenerate}
          regenerateDisabled={regenerateDisabled}
          onRegenerate={onRegenerate}
          canGenerateVoice={voice.canGenerate}
          voiceRecord={voice.byMessage.get(message.id)}
          voiceReadState={voice.readState}
          voiceLoad={voice.load}
          voiceConfig={voice.config}
          voiceSubmitting={voice.submittingMessageId === message.id}
          onGenerateVoice={voice.generate}
          likeFeedbackText={
            likes.likeFeedback?.sessionId === e.activeSessionId &&
            likes.likeFeedback.messageId === message.id
              ? (likes.likeFeedback.text ?? undefined)
              : undefined
          }
          onLikeConfirmed={likes.handleLikeConfirmed}
          onLikeFeedback={likes.handleLikeFeedback}
          branchErrorText={branch.error?.messageId === message.id ? branch.error.text : undefined}
        />
      );
    },
    [
      pure,
      onRegenerate,
      e.activeSessionId,
      e.characterId,
      e.session.returnTo,
      voice.canGenerate,
      voice.byMessage,
      voice.readState,
      voice.load,
      voice.config,
      voice.submittingMessageId,
      voice.generate,
      image.byMessage,
      image.billing,
      image.view,
      image.reload,
      image.canDraw,
      image.submitting,
      image.draw,
      characterAvatarUrl,
      likes.likeFeedback,
      likes.handleLikeConfirmed,
      likes.handleLikeFeedback,
      branch.error,
    ]
  );
}

type ImageSlotProps = {
  imageState: ReplyImageState | undefined;
  imageNextBilling: MediaBillingPreview | undefined;
  onViewImage: (messageId: string) => void;
  onReloadImage: (url: string) => void;
};

/** 纯净模式下回复底部只留画好的图，最后一条再留「换一个」；返回 null 时气泡不会回落到编辑菜单。 */
const ChatPagePureFooter = memo(function ChatPagePureFooter({
  message,
  showRegenerate,
  regenerateDisabled,
  onRegenerate,
  imageState,
  onViewImage,
  onReloadImage,
}: ImageSlotProps & {
  message: ChatMessage;
  showRegenerate: boolean;
  regenerateDisabled: boolean;
  onRegenerate: () => void;
}) {
  if (!showRegenerate && !imageState?.image) return null;
  return (
    <>
      {showRegenerate ? (
        <div className="-mr-2 flex justify-end">
          <ChatRegenerateButton
            onRegenerate={onRegenerate}
            pending={false}
            disabled={regenerateDisabled}
            label={getChatReplyPresentation(message) === 'complete' ? '换一个回复' : '重新生成'}
          />
        </div>
      ) : null}
      <ChatReplyImageSlot
        messageId={message.id}
        state={imageState}
        imageOnly
        onView={onViewImage}
        onReload={onReloadImage}
      />
    </>
  );
});

function useVoiceFooterProps({
  showVoice,
  canGenerateVoice,
  voiceRecord,
  voiceReadState,
  voiceLoad,
  voiceConfig,
  voiceSubmitting,
  onGenerateVoice,
  activeSessionId,
  characterId,
  messageId,
  returnTo,
}: {
  showVoice: boolean;
  canGenerateVoice: boolean;
  voiceRecord: ReturnType<ChatPageModel['voice']['byMessage']['get']>;
  voiceReadState: ChatPageModel['voice']['readState'];
  voiceLoad: ChatPageModel['voice']['load'];
  voiceConfig: ChatPageModel['voice']['config'];
  voiceSubmitting: boolean;
  onGenerateVoice: ChatPageModel['voice']['generate'];
  activeSessionId: string | null;
  characterId: string;
  messageId: string;
  returnTo: string;
}) {
  const handleGenerateVoice = useCallback(
    () => onGenerateVoice(messageId),
    [onGenerateVoice, messageId]
  );
  return useMemo(
    () =>
      showVoice
        ? {
            voice: voiceRecord,
            readState: voiceReadState,
            onLoad: voiceLoad,
            playbackRate: voiceConfig?.config.playback_rate ?? 1,
            submitting: voiceSubmitting,
            onGenerate: canGenerateVoice ? handleGenerateVoice : null,
            customHref:
              canGenerateVoice && activeSessionId
                ? customVoicePath(characterId, messageId, {
                    sessionId: activeSessionId,
                    returnTo,
                  })
                : null,
            freeTrialLimit: voiceConfig?.next_billing.free_trial_limit ?? null,
            hints: {
              overLimit: voiceConfig?.hints?.over_limit ?? '',
              draftFailed: voiceConfig?.hints?.draft_failed ?? '',
              ttsFailed: voiceConfig?.hints?.tts_failed ?? '',
            },
          }
        : null,
    [
      showVoice,
      canGenerateVoice,
      voiceRecord,
      voiceReadState,
      voiceLoad,
      voiceConfig,
      voiceSubmitting,
      handleGenerateVoice,
      activeSessionId,
      characterId,
      messageId,
      returnTo,
    ]
  );
}

function FooterNotices({ like, branchError }: { like?: string; branchError?: string }) {
  return (
    <>
      {like ? (
        <p role="status" className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          {like}
        </p>
      ) : null}
      {branchError ? (
        <p role="alert" className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          {branchError}
        </p>
      ) : null}
    </>
  );
}

type DrawProps = {
  message: ChatMessage;
  imageState: ReplyImageState | undefined;
  drawSubmitting: boolean;
  onDraw: (messageId: string) => void;
};

function LatestDrawButton({ message, imageState, drawSubmitting, onDraw }: DrawProps) {
  return (
    <ChatDrawButton
      messageId={message.id}
      state={imageState}
      submitting={drawSubmitting}
      labelled={useImageIntro(message).labelled}
      onDraw={onDraw}
    />
  );
}

/** 只有最新一条回复会在引导期间带字；历史回复固定是小图标，也不订阅引导状态。 */
function DrawAction({ latest, ...props }: DrawProps & { latest: boolean }) {
  if (latest) return <LatestDrawButton {...props} />;
  return (
    <ChatDrawButton
      messageId={props.message.id}
      state={props.imageState}
      submitting={props.drawSubmitting}
      onDraw={props.onDraw}
    />
  );
}

function LatestDrawInvite({
  message,
  imageState,
  drawSubmitting,
  onDraw,
  coverUrl,
}: DrawProps & { coverUrl: string | null }) {
  const { card, hideCard, dismiss } = useImageIntro(message);
  if (!card || drawSubmitting || imageState?.pending || imageState?.image) return null;
  return (
    <ChatDrawInvite
      coverUrl={coverUrl}
      onDraw={() => {
        hideCard();
        onDraw(message.id);
      }}
      onDismiss={dismiss}
    />
  );
}

type ChatPageFooterProps = ImageSlotProps & {
  canDraw: boolean;
  drawSubmitting: boolean;
  onDraw: (messageId: string) => void;
  coverUrl: string | null;
  message: ChatMessage;
  tools: ReactNode;
  editAction: ReactNode;
  activeSessionId: string | null;
  characterId: string;
  returnTo: string;
  showRegenerate: boolean;
  regenerateDisabled: boolean;
  onRegenerate: () => void;
  canGenerateVoice: boolean;
  voiceRecord: ReturnType<ChatPageModel['voice']['byMessage']['get']>;
  voiceReadState: ChatPageModel['voice']['readState'];
  voiceLoad: ChatPageModel['voice']['load'];
  voiceConfig: ChatPageModel['voice']['config'];
  voiceSubmitting: boolean;
  onGenerateVoice: ChatPageModel['voice']['generate'];
  likeFeedbackText?: string;
  onLikeConfirmed: ChatPageModel['likes']['handleLikeConfirmed'];
  onLikeFeedback: ChatPageModel['likes']['handleLikeFeedback'];
  branchErrorText?: string;
};

const ChatPageFooter = memo(function ChatPageFooter({
  message,
  tools,
  editAction,
  activeSessionId,
  characterId,
  returnTo,
  showRegenerate,
  regenerateDisabled,
  onRegenerate,
  canGenerateVoice,
  voiceRecord,
  voiceReadState,
  voiceLoad,
  voiceConfig,
  voiceSubmitting,
  onGenerateVoice,
  likeFeedbackText,
  onLikeConfirmed,
  onLikeFeedback,
  branchErrorText,
  imageState,
  imageNextBilling,
  canDraw,
  drawSubmitting,
  onDraw,
  coverUrl,
  onViewImage,
  onReloadImage,
}: ChatPageFooterProps) {
  const showMedia =
    !message.inherited &&
    getChatReplyPresentation(message) === 'complete' &&
    message.turn_index > 0;
  // 语音下线后，以前生成的还能播，只是不能再生成
  const showVoice = showMedia && (canGenerateVoice || voiceRecord?.status === 'ready');
  const showDraw = showMedia && canDraw;
  const drawProps = { message, imageState, drawSubmitting, onDraw };
  const showLike = canLikeMessage(message);
  const voiceProps = useVoiceFooterProps({
    showVoice,
    canGenerateVoice,
    voiceRecord,
    voiceReadState,
    voiceLoad,
    voiceConfig,
    voiceSubmitting,
    onGenerateVoice,
    activeSessionId,
    characterId,
    messageId: message.id,
    returnTo,
  });
  if (!showMedia && !showRegenerate && !canBranchFromMessage(message) && !showLike) return null;
  return (
    <div>
      <ChatMessageVoiceFooter
        charCount={message.content.length}
        likeAction={
          showLike ? (
            <ChatMessageLikeButton
              message={message}
              onConfirmed={onLikeConfirmed}
              onFeedback={onLikeFeedback}
            />
          ) : null
        }
        toolsAction={
          <>
            {showDraw ? <DrawAction {...drawProps} latest={showRegenerate} /> : null}
            {tools}
          </>
        }
        editAction={editAction}
        voice={voiceProps}
        regenerate={
          showRegenerate ? (
            <ChatRegenerateButton
              onRegenerate={onRegenerate}
              pending={false}
              disabled={regenerateDisabled}
              label={getChatReplyPresentation(message) === 'complete' ? '换一个回复' : '重新生成'}
            />
          ) : null
        }
      />
      <ChatReplyImageSlot
        messageId={message.id}
        state={imageState}
        nextBilling={imageNextBilling}
        onView={onViewImage}
        onReload={onReloadImage}
      />
      {showDraw && showRegenerate ? <LatestDrawInvite {...drawProps} coverUrl={coverUrl} /> : null}
      <FooterNotices like={likeFeedbackText} branchError={branchErrorText} />
    </div>
  );
});
