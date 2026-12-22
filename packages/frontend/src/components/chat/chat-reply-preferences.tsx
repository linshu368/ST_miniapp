'use client';
import type { ReactNode } from 'react';
import { ChevronDown, Quote } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useGenerationConfigOverride } from '@/lib/api/generation-config';
import { ChatDriveModePicker } from './chat-drive-mode-picker';
import { ChatNarrativePersonPicker } from './chat-narrative-person-picker';
import { ChatReplyLengthPicker } from './chat-reply-length-picker';
import { ChatReplySlotCards } from './chat-reply-slot-cards';
import { ChatReplyStylePicker } from './chat-reply-style-picker';
import type { ReplyDetailsDefaultOpen } from './reply-preference-display';
import { MAX_CUSTOM_INSTRUCTIONS, useChatReplyPreferences } from './use-chat-reply-preferences';
import { ProsePresetChips } from '@/components/continuations/prose-preset-chips';
interface ChatReplyPreferencesProps {
  maxContentHeight: number;
  detailsDefaultOpen: ReplyDetailsDefaultOpen;
  onDetailsDefaultOpenChange: (value: ReplyDetailsDefaultOpen) => void;
  thinkingControl?: ReactNode;
}

/**
 * 输入框上方的「自定义」抽屉；用户偏好仍只经 generation-config 写入，自己加的回复风格走
 * /api/v1/custom-reply-styles。区域名保留「回复偏好」：新手引导靠它找到这个抽屉。
 */
export function ChatReplyPreferences({
  maxContentHeight,
  detailsDefaultOpen,
  onDetailsDefaultOpenChange,
  thinkingControl,
}: ChatReplyPreferencesProps) {
  const model = useChatReplyPreferences();
  const { open } = model;

  return (
    <section
      className={cn(
        'mb-1.5 flex min-h-[38px] shrink flex-col overflow-hidden rounded-2xl border transition-colors motion-reduce:transition-none',
        open ? 'border-border bg-card/95' : 'border-transparent bg-transparent'
      )}
      aria-label="回复偏好"
    >
      <PreferenceHeader model={model} thinkingControl={thinkingControl} />

      {open ? (
        <PreferenceContent
          model={model}
          maxContentHeight={maxContentHeight}
          detailsDefaultOpen={detailsDefaultOpen}
          onDetailsDefaultOpenChange={onDetailsDefaultOpenChange}
        />
      ) : null}
    </section>
  );
}

type ModelProps = { model: ReturnType<typeof useChatReplyPreferences> };

function PreferenceHeader({
  model,
  thinkingControl,
}: ModelProps & Pick<ChatReplyPreferencesProps, 'thinkingControl'>) {
  const { open, guideVisible, changeOpen, pointerStartY, suppressClick } = model;
  const testOnly = useGenerationConfigOverride() !== null;
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (suppressClick.current) {
            suppressClick.current = false;
            return;
          }
          changeOpen(!open);
        }}
        onPointerDown={(event) => {
          pointerStartY.current = event.clientY;
        }}
        onPointerUp={(event) => {
          const start = pointerStartY.current;
          pointerStartY.current = null;
          if (start === null) return;
          const distance = event.clientY - start;
          if (distance <= -20) {
            suppressClick.current = true;
            changeOpen(true);
          }
          if (distance >= 20) {
            suppressClick.current = true;
            changeOpen(false);
          }
        }}
        onPointerCancel={() => {
          pointerStartY.current = null;
        }}
        className="relative grid min-h-10 min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1.5 px-2.5 pb-1 pt-2 text-left touch-pan-x"
      >
        <span className="absolute left-1/2 top-0.5 h-0.5 w-8 -translate-x-1/2 rounded-full bg-muted-foreground/35" />
        <span className="text-[11px] font-semibold text-primary">自定义</span>
        {testOnly ? (
          <span className="justify-self-start rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-medium text-primary">
            仅试聊
          </span>
        ) : (
          <span
            className={cn(
              'pointer-events-none min-w-0 truncate text-[10px] font-medium text-primary',
              !guideVisible && 'invisible'
            )}
            aria-hidden={!guideVisible}
          >
            调整回复长度与内容
          </span>
        )}
        <ChevronDown
          className={cn(
            'size-3.5 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
            open && 'rotate-180'
          )}
          aria-hidden
        />
      </button>
      {thinkingControl}
    </div>
  );
}

function PreferenceContent({
  model,
  maxContentHeight,
  detailsDefaultOpen,
  onDetailsDefaultOpenChange,
}: ModelProps & Omit<ChatReplyPreferencesProps, 'thinkingControl'>) {
  const { setScroller, driveModes, narrativePersons, config, pendingDriveMode } = model;
  // 从上到下按老用户改过的比例排：风格 → 长度 → 剧情模式 → 文风 → 人称/名字 → 模块
  return (
    <div
      ref={setScroller}
      className="chat-scroll-area min-h-0 divide-y divide-foreground/[0.07] overflow-y-auto overscroll-contain px-3.5 pb-3.5 pt-1.5"
      style={{ maxHeight: Math.min(maxContentHeight, 384) }}
    >
      <CreatorTestNote />
      <PreferenceStyles model={model} />
      <ChatReplyLengthPicker model={model} />
      {driveModes && config ? (
        <ChatDriveModePicker
          driveModes={driveModes}
          activeId={config.pref_drive_mode}
          pendingId={pendingDriveMode}
          failed={model.driveModeFailed}
          onChange={model.changeDriveMode}
        />
      ) : null}
      <PreferenceInstructions model={model} />
      {narrativePersons && config ? (
        <ChatNarrativePersonPicker
          persons={narrativePersons}
          config={config}
          storyNameDraft={model.storyNameDraft}
        />
      ) : null}
      <ChatReplySlotCards
        model={model}
        detailsDefaultOpen={detailsDefaultOpen}
        onDetailsDefaultOpenChange={onDetailsDefaultOpenChange}
      />
    </div>
  );
}

/** 试聊里：说明这份只在试聊生效；和平时不一样时可一键恢复。 */
function CreatorTestNote() {
  const override = useGenerationConfigOverride();
  if (!override) return null;
  return (
    <div className="flex min-h-11 items-center gap-2 pb-1 text-[11px] text-muted-foreground">
      <span className="min-w-0 flex-1">这里改的只在试聊里生效，不影响你平时聊天</span>
      {override.customized ? (
        <button
          type="button"
          onClick={override.reset}
          className="min-h-11 shrink-0 text-[11px] font-medium text-primary"
        >
          恢复成平时的
        </button>
      ) : null}
    </div>
  );
}

function PreferenceStyles({ model }: ModelProps) {
  const {
    styleOptions,
    pendingStyleValues,
    pendingStyleRequests,
    config,
    failedStyleValues,
    toggleReplyStyle,
  } = model;
  const customStyles = config?.custom_reply_styles ?? [];
  if (styleOptions.length === 0 && customStyles.length === 0) return null;
  const hasOptimistic = (id: string) =>
    Object.prototype.hasOwnProperty.call(pendingStyleValues, id);
  return (
    <ChatReplyStylePicker
      options={styleOptions}
      isEnabled={(id) =>
        hasOptimistic(id)
          ? pendingStyleValues[id] === true
          : config?.pref_reply_styles?.[id] === true
      }
      isPending={(id) => Boolean(pendingStyleRequests[id])}
      failedIds={failedStyleValues}
      customStyles={customStyles}
      disabled={!config}
      onToggle={toggleReplyStyle}
    />
  );
}

/** 文风偏好：便签样式，停笔防抖自动保存并在失焦/收起/发送前兜底提交。 */
function PreferenceInstructions({ model }: ModelProps) {
  const { config, instructionsDraft, saveFailed } = model;
  const failed = instructionsDraft.failed || saveFailed;
  const status = instructionsDraft.saving
    ? '保存中…'
    : instructionsDraft.saved && !instructionsDraft.dirty
      ? '已保存'
      : null;
  return (
    <section aria-label="文风偏好" className="py-3 first:pt-1">
      <div className="mb-2 flex min-h-[22px] items-center gap-2">
        <h3 className="text-[13px] font-semibold text-foreground">文风偏好</h3>
        <span className="rounded-full bg-primary/10 px-2 py-px text-[10px] font-medium text-primary">
          所有角色
        </span>
      </div>
      <ProsePresetChips />
      <div className="relative">
        <Quote
          className="pointer-events-none absolute left-[11px] top-[11px] size-3.5 text-primary/70"
          strokeWidth={1.6}
          aria-hidden
        />
        <textarea
          value={instructionsDraft.value}
          onChange={(event) => instructionsDraft.onChange(event.target.value)}
          onBlur={instructionsDraft.onBlur}
          onCompositionStart={instructionsDraft.onCompositionStart}
          onCompositionEnd={instructionsDraft.onCompositionEnd}
          maxLength={MAX_CUSTOM_INSTRUCTIONS}
          disabled={!config}
          aria-label="文风偏好"
          placeholder="例如：保持克制，少用修辞"
          rows={2}
          className="block w-full resize-none rounded-xl border border-transparent bg-foreground/[0.065] py-[9px] pl-8 pr-3 text-[13px] leading-5 text-foreground placeholder:text-muted-foreground focus-visible:border-primary/55 focus-visible:outline-none disabled:opacity-50"
        />
      </div>
      {failed ? (
        <p className="mt-1.5 text-[10px] text-destructive" role="alert">
          保存失败，请重试
        </p>
      ) : status ? (
        <p className="mt-1.5 text-right text-[10px] text-muted-foreground" role="status">
          {status}
        </p>
      ) : null}
    </section>
  );
}
