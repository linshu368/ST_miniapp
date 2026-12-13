'use client';
import { Bookmark } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isInstructionSlotEnabled } from './chat-generation-settings-state';
import type { ReplyDetailsDefaultOpen } from './reply-preference-display';
import { SLOT_CONFIG, type useChatReplyPreferences } from './use-chat-reply-preferences';

type Model = ReturnType<typeof useChatReplyPreferences>;

interface ChatReplySlotCardsProps {
  model: Model;
  detailsDefaultOpen: ReplyDetailsDefaultOpen;
  onDetailsDefaultOpenChange: (value: ReplyDetailsDefaultOpen) => void;
}

/** 回复模块：记忆栏、可选项各一张卡，带小样；开关在右上，「默认 展开/收起」在下。 */
export function ChatReplySlotCards({
  model,
  detailsDefaultOpen,
  onDetailsDefaultOpenChange,
}: ChatReplySlotCardsProps) {
  const { pendingSlotValues, config, toggleSlot } = model;
  return (
    <section aria-label="回复模块显示偏好" className="py-3 first:pt-1">
      <h3 className="mb-2 text-[13px] font-semibold text-foreground">回复模块</h3>
      <div className="grid grid-cols-2 gap-2.5">
        {SLOT_CONFIG.map((slot) => {
          const pending = Object.prototype.hasOwnProperty.call(pendingSlotValues, slot.key);
          const enabled = config
            ? (pendingSlotValues[slot.key] ?? isInstructionSlotEnabled(config[slot.preference]))
            : false;
          const defaultOpen = detailsDefaultOpen[slot.key];
          return (
            <div
              key={slot.key}
              className="flex min-w-0 flex-col gap-2.5 rounded-[14px] bg-foreground/[0.045] px-[11px] pb-2.5 pt-[11px]"
            >
              <div className="flex items-center justify-between">
                <b className="text-[13px] font-semibold text-foreground">{slot.label}</b>
                <SlotSwitch
                  label={slot.label}
                  checked={enabled}
                  pending={pending}
                  disabled={!config || pending}
                  onClick={() => toggleSlot(slot)}
                />
              </div>
              <SlotPreview kind={slot.key} dim={!enabled} />
              <div
                className={cn(
                  'flex items-center justify-between text-[11px] text-muted-foreground',
                  !enabled && 'pointer-events-none opacity-35'
                )}
              >
                <span>默认</span>
                <DefaultOpenSeg
                  label={slot.label}
                  value={defaultOpen}
                  disabled={!enabled}
                  onChange={(value) =>
                    onDetailsDefaultOpenChange({ ...detailsDefaultOpen, [slot.key]: value })
                  }
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function SlotSwitch({
  label,
  checked,
  pending,
  disabled,
  onClick,
}: {
  label: string;
  checked: boolean;
  pending: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      aria-busy={pending}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "relative h-[22px] w-[38px] shrink-0 rounded-full p-0.5 after:absolute after:-inset-x-1.5 after:-inset-y-2.5 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-wait",
        checked ? 'bg-primary' : 'bg-muted-foreground/30'
      )}
    >
      <span
        className={cn(
          'block size-[18px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.22)] transition-transform duration-150 motion-reduce:transition-none',
          checked && 'translate-x-4'
        )}
      />
    </button>
  );
}

/** 两档小分段：滑块用 transform 移动。 */
function DefaultOpenSeg({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  const options = [
    { open: true, text: '展开' },
    { open: false, text: '收起' },
  ];
  return (
    <div
      role="group"
      aria-label={`${label}默认展开或收起`}
      className="relative grid auto-cols-fr grid-flow-col rounded-[9px] bg-foreground/[0.065] p-0.5"
    >
      <span
        aria-hidden
        className="absolute bottom-0.5 left-0.5 top-0.5 w-[calc(50%-2px)] rounded-[7px] bg-card shadow-[0_1px_3px_hsl(0_0%_0%/0.14),inset_0_0_0_1px_hsl(var(--primary)/0.5)] transition-transform duration-200 motion-reduce:transition-none dark:bg-primary/[0.17] dark:shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.5)]"
        style={{ transform: value ? 'translateX(0)' : 'translateX(100%)' }}
      />
      {options.map((option) => (
        <button
          key={option.text}
          type="button"
          aria-pressed={value === option.open}
          disabled={disabled}
          onClick={() => onChange(option.open)}
          className={cn(
            'relative z-10 h-6 px-2 text-[11px]',
            value === option.open
              ? 'font-semibold text-primary'
              : 'font-medium text-muted-foreground'
          )}
        >
          {option.text}
        </button>
      ))}
    </div>
  );
}

function SlotPreview({ kind, dim }: { kind: 'memory' | 'choice'; dim: boolean }) {
  return (
    <div
      aria-hidden
      className={cn(
        'flex h-10 rounded-[9px] border border-dashed border-foreground/[0.12] bg-background/70 px-2 py-[7px] transition-opacity duration-150 motion-reduce:transition-none',
        kind === 'memory' ? 'items-center gap-[7px]' : 'flex-col justify-center gap-1',
        dim && 'opacity-30'
      )}
    >
      {kind === 'memory' ? (
        <>
          <Bookmark className="size-[13px] shrink-0 text-primary" strokeWidth={2} />
          <span className="flex flex-1 flex-col gap-1">
            <i className="block h-[3px] w-[90%] rounded-sm bg-foreground/[0.22]" />
            <i className="block h-[3px] w-[60%] rounded-sm bg-foreground/[0.22]" />
          </span>
        </>
      ) : (
        <>
          <span className="flex h-3 items-center rounded-full border border-primary/55 px-1.5">
            <i className="block h-[3px] w-[60%] rounded-sm bg-primary/55" />
          </span>
          <span className="flex h-3 items-center rounded-full border border-primary/55 px-1.5">
            <i className="block h-[3px] w-[45%] rounded-sm bg-primary/55" />
          </span>
        </>
      )}
    </div>
  );
}
