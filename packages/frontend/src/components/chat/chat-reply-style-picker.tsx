'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, PenLine, Plus } from 'lucide-react';
import type { CustomReplyStyle, PublicReplyStyleOption } from '@miniapp/shared';
import { cn } from '@/lib/utils';
import { ChatCustomReplyStyleEditor } from './chat-custom-reply-style-editor';
import { claimReplyStyleExplainAuto } from './reply-preference-display';
import { useCustomReplyStyles, type CustomReplyStylesModel } from './use-custom-reply-styles';

interface ChatReplyStylePickerProps {
  options: PublicReplyStyleOption[];
  /** 预设风格当前是否选中（含进行中的乐观值） */
  isEnabled: (id: string) => boolean;
  isPending: (id: string) => boolean;
  failedIds: Record<string, boolean>;
  customStyles: CustomReplyStyle[];
  disabled: boolean;
  onToggle: (id: string) => void;
}

const CHIP =
  'inline-flex h-8 items-center rounded-full border text-[12.5px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-reply-style/50';
const CHIP_ON =
  'border-reply-style/55 bg-reply-style/10 text-reply-style dark:bg-reply-style/[0.14]';
const CHIP_OFF = 'border-border text-muted-foreground';

/**
 * 回复风格：预设标签 + 自己加的标签 + 末尾的「＋」，说明收在 ? 里。
 * 预设标签的说明只给人看（模型收到的是运营配置里的规则）；自己加的标签，具体要求原文就是喂给模型的。
 * 组件随「自定义」每次打开重新挂载，所以在这里领取「新设备前两次自动展开说明」。
 */
export function ChatReplyStylePicker(props: ChatReplyStylePickerProps) {
  const custom = useCustomReplyStyles(props.customStyles);
  const [explainOpen, setExplainOpen] = useState(false);
  const autoExplainClaimed = useRef(false);

  useEffect(() => {
    if (autoExplainClaimed.current) return;
    autoExplainClaimed.current = true;
    if (claimReplyStyleExplainAuto()) setExplainOpen(true);
  }, []);

  const toggleExplain = () => {
    setExplainOpen((open) => !open);
    if (!explainOpen) custom.closeEditor();
  };
  const openEditor = (target: 'new' | string) => {
    setExplainOpen(false);
    custom.openEditor(target);
  };
  const failedNames = [
    ...props.options.filter((option) => props.failedIds[option.id]).map((option) => option.name),
    ...props.customStyles
      .filter((style) => custom.failedToggles[style.id])
      .map((style) => style.name),
  ];

  return (
    <section aria-label="回复风格" className="py-3 first:pt-1">
      <div className="mb-2 flex min-h-[22px] items-center gap-2">
        <h3 className="text-[13px] font-semibold text-foreground">回复风格</h3>
        <span className="text-[11px] text-muted-foreground">可多选</span>
        <span className="flex-1" />
        <button
          type="button"
          aria-label="回复风格说明"
          aria-expanded={explainOpen}
          onClick={toggleExplain}
          className={cn(
            "relative grid size-[22px] shrink-0 place-items-center rounded-full border text-xs font-semibold after:absolute after:-inset-2.5 after:content-['']",
            explainOpen
              ? 'border-reply-style/60 bg-reply-style/10 text-reply-style'
              : 'border-muted-foreground/45 text-muted-foreground'
          )}
        >
          ?
        </button>
      </div>
      <StyleChips {...props} custom={custom} onOpenEditor={openEditor} />
      {failedNames.length > 0 ? (
        <p className="mt-1.5 text-[10px] text-destructive" role="alert">
          {failedNames.map((name) => `「${name}」`).join('')}未保存，请重试
        </p>
      ) : null}
      {explainOpen ? (
        <StyleExplain options={props.options} customStyles={props.customStyles} />
      ) : null}
      {custom.editing ? (
        <ChatCustomReplyStyleEditor
          key={custom.editing}
          style={custom.editingStyle}
          pending={custom.editorPending}
          deletePending={custom.deletePending}
          error={custom.editorError}
          onSave={(draft) => void custom.save(draft)}
          onCancel={custom.closeEditor}
          onDelete={() => void custom.deleteEditing()}
        />
      ) : null}
    </section>
  );
}

function StyleChips({
  options,
  isEnabled,
  isPending,
  customStyles,
  disabled,
  onToggle,
  custom,
  onOpenEditor,
}: ChatReplyStylePickerProps & {
  custom: CustomReplyStylesModel;
  onOpenEditor: (target: 'new' | string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-x-[5px] gap-y-[7px]">
      {options.map((option) => {
        const enabled = isEnabled(option.id);
        return (
          <button
            key={option.id}
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-busy={isPending(option.id)}
            disabled={disabled || isPending(option.id)}
            onClick={() => onToggle(option.id)}
            className={cn(CHIP, 'gap-1 px-3 disabled:cursor-wait', enabled ? CHIP_ON : CHIP_OFF)}
          >
            {enabled ? (
              <Check className="-ml-0.5 size-[13px]" strokeWidth={2.6} aria-hidden />
            ) : null}
            {option.name}
          </button>
        );
      })}
      {customStyles.map((style) => (
        <CustomChip
          key={style.id}
          style={style}
          editing={custom.editing === style.id}
          pending={Object.prototype.hasOwnProperty.call(custom.pendingToggles, style.id)}
          disabled={disabled}
          onToggle={() => custom.toggle(style)}
          onEdit={custom.readOnly ? null : () => onOpenEditor(style.id)}
        />
      ))}
      {custom.readOnly ? null : (
        <button
          type="button"
          aria-label="加回复风格"
          aria-expanded={custom.editing === 'new'}
          disabled={disabled || custom.full}
          onClick={() => onOpenEditor('new')}
          className={cn(
            CHIP,
            'w-10 justify-center border-[1.5px] border-dashed border-reply-style/70 text-reply-style disabled:border-muted-foreground/60 disabled:text-muted-foreground disabled:opacity-35',
            custom.editing === 'new' && 'border-solid bg-reply-style/15'
          )}
        >
          <Plus className="size-4" strokeWidth={2.6} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** 自己加的标签：点名字开关，点右边的笔改或删。 */
function CustomChip({
  style,
  editing,
  pending,
  disabled,
  onToggle,
  onEdit,
}: {
  style: CustomReplyStyle;
  editing: boolean;
  pending: boolean;
  disabled: boolean;
  onToggle: () => void;
  /** null = 只能开关（试聊里） */
  onEdit: (() => void) | null;
}) {
  return (
    <span
      className={cn(
        CHIP,
        'items-stretch overflow-hidden',
        style.enabled ? CHIP_ON : cn(CHIP_OFF, 'border-dashed')
      )}
    >
      <button
        type="button"
        role="switch"
        aria-checked={style.enabled}
        aria-busy={pending}
        disabled={disabled || pending}
        onClick={onToggle}
        className="inline-flex items-center gap-1 pl-3 pr-2 focus-visible:outline-none disabled:cursor-wait"
      >
        {style.enabled ? (
          <Check className="-ml-0.5 size-[13px]" strokeWidth={2.6} aria-hidden />
        ) : null}
        {style.name}
      </button>
      {onEdit ? (
        <button
          type="button"
          aria-label={`改「${style.name}」`}
          aria-expanded={editing}
          disabled={disabled}
          onClick={onEdit}
          className={cn(
            'grid w-[26px] place-items-center border-l focus-visible:outline-none',
            style.enabled ? 'border-reply-style/30' : 'border-dashed border-foreground/20',
            editing && 'bg-reply-style/15'
          )}
        >
          <PenLine className="size-3" strokeWidth={2} aria-hidden />
        </button>
      ) : null}
    </span>
  );
}

function StyleExplain({
  options,
  customStyles,
}: {
  options: PublicReplyStyleOption[];
  customStyles: CustomReplyStyle[];
}) {
  const ITEM =
    'border-t border-foreground/[0.07] py-2 text-xs leading-[1.6] text-foreground/80 first:border-t-0';
  return (
    <div className="mt-2.5 rounded-xl bg-foreground/[0.045] px-3 py-1">
      {options.map((option) => (
        <p key={option.id} className={ITEM}>
          <b className="mb-px block font-semibold text-reply-style">{option.name}</b>
          <span>{option.description}</span>
        </p>
      ))}
      {customStyles.map((style) => (
        <p key={style.id} className={cn(ITEM, 'break-words')}>
          <b className="mb-px block font-semibold text-reply-style">
            {style.name}
            <span className="ml-1.5 inline-block rounded-full bg-reply-style/15 px-1.5 align-[1px] text-[10px] font-medium">
              你加的
            </span>
          </b>
          <span>{style.instructions}</span>
        </p>
      ))}
    </div>
  );
}
