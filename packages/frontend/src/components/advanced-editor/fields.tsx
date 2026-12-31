'use client';

import { useId, useState, type ReactNode } from 'react';
import { ArrowUp, Maximize2, Plus, X, type LucideIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useVisualViewportHeight } from '@/lib/use-visual-viewport-height';
import { useTelegramBackButton } from '@/lib/telegram';
import { cn } from '@/lib/utils';

const INPUT =
  'w-full rounded-xl border border-border bg-background px-3.5 text-[15px] text-foreground outline-none transition-colors placeholder:text-[13px] placeholder:text-muted-foreground focus:border-primary/60';
const CODE = 'break-all font-mono text-[13px] leading-[1.55]';
export const chars = (text: string) => `${text.length.toLocaleString('en-US')} 字`;

export function Label({
  children,
  required,
  extra,
  htmlFor,
}: {
  children: ReactNode;
  required?: boolean;
  extra?: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="mb-1.5 flex min-h-7 items-center gap-2">
      <label htmlFor={htmlFor} className="text-[13px] font-semibold">
        {children}
        {required ? <span className="ml-0.5 text-destructive">*</span> : null}
      </label>
      <span className="ml-auto flex items-center gap-1 text-[11.5px] text-muted-foreground">
        {extra}
      </span>
    </div>
  );
}

interface TextProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  placeholder?: string;
}

export function TextField({
  label,
  value,
  onChange,
  required,
  placeholder,
  hideLabel,
  code,
  maxLength = 500,
}: TextProps & { hideLabel?: boolean; code?: boolean; maxLength?: number }) {
  const id = useId();
  return (
    <div className="min-w-0 flex-1">
      {hideLabel ? null : (
        <Label htmlFor={id} required={required}>
          {label}
        </Label>
      )}
      <input
        id={id}
        aria-label={label}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // 在表单里要留给提交用，先失焦就提交不了
          const { form } = event.currentTarget;
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && !form)
            event.currentTarget.blur();
        }}
        className={cn(INPUT, 'h-11', code && CODE)}
      />
    </div>
  );
}

/** 长文本：带字数和全屏编辑。提示词、网页、CSS 动辄几万字，小框里没法改。 */
export function TextArea({
  label,
  value,
  onChange,
  required,
  placeholder,
  rows = 6,
  code,
  extra,
  hideLabel,
  hint,
  readOnly,
}: TextProps & {
  /** 标题下面一行小字 */
  hint?: string;
  rows?: number;
  code?: boolean;
  extra?: ReactNode;
  hideLabel?: boolean;
  readOnly?: boolean;
}) {
  const id = useId();
  const [full, setFull] = useState(false);
  const input = {
    value,
    placeholder,
    readOnly,
    'aria-label': label,
    spellCheck: !code,
    onChange: (event: { target: { value: string } }) => onChange(event.target.value),
  };
  return (
    <div>
      {hideLabel ? null : (
        <Label
          htmlFor={id}
          required={required}
          extra={
            <>
              {extra}
              <span>{chars(value)}</span>
              <button
                type="button"
                aria-label={`全屏编辑${label}`}
                onClick={() => setFull(true)}
                className="-my-2 -mr-2 grid size-10 place-items-center text-primary"
              >
                <Maximize2 className="size-4" aria-hidden />
              </button>
            </>
          }
        >
          {label}
        </Label>
      )}
      {hint ? <p className="-mt-1.5 mb-1.5 text-xs text-muted-foreground">{hint}</p> : null}
      <textarea
        id={id}
        rows={rows}
        {...input}
        className={cn(
          INPUT,
          'chat-scroll-area block resize-none py-2.5 leading-relaxed',
          code && CODE
        )}
      />
      {full ? (
        <FullScreenText label={label} onClose={() => setFull(false)}>
          <textarea
            autoFocus
            {...input}
            className={cn(
              'chat-scroll-area min-h-0 flex-1 resize-none bg-background px-4 py-3 text-[15px] leading-relaxed outline-none',
              code && CODE
            )}
          />
        </FullScreenText>
      ) : null}
    </div>
  );
}

function FullScreenText({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  // 键盘弹起时只占可视区域，最后几行才不会被挡住
  const height = useVisualViewportHeight();
  useTelegramBackButton(onClose, 'dialog');
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="left-0 top-0 flex h-[100dvh] w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 border-0 p-0"
        style={height ? { height } : undefined}
      >
        <div className="flex items-center border-b border-border px-4 pb-1.5 pt-[calc(env(safe-area-inset-top)+0.375rem)]">
          <DialogTitle className="flex-1 text-[15px] font-semibold">{label}</DialogTitle>
          <DialogDescription className="sr-only">全屏编辑</DialogDescription>
          <button type="button" onClick={onClose} className="min-h-11 px-2 text-sm text-primary">
            完成
          </button>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** 数字框：输入途中允许为空，离开时才收进范围。 */
export function NumberField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const next = Number(draft);
    if (draft.trim() && Number.isFinite(next))
      onChange(Math.min(max, Math.max(min, Math.trunc(next))));
    setDraft(null);
  };
  return (
    <div className="min-w-0">
      <Label htmlFor={id}>{label}</Label>
      <input
        id={id}
        inputMode="numeric"
        enterKeyHint="done"
        value={draft ?? String(value)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        className={cn(INPUT, 'h-11')}
      />
    </div>
  );
}

export function SmallButton({
  icon: Icon,
  onClick,
  children,
  disabled,
}: {
  icon?: LucideIcon;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex min-h-10 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-border bg-card px-3 text-[12.5px] text-primary disabled:opacity-45"
    >
      {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
      {children}
    </button>
  );
}

/** 一个输入框加「添加」。回车、点添加、打完字直接点别处都算加上，不然很容易漏。 */
export function QuickAdd({
  label,
  placeholder,
  maxLength,
  onAdd,
}: {
  label: string;
  placeholder?: string;
  maxLength?: number;
  /** 返回 false 表示没收下，输入的字留着改 */
  onAdd: (text: string) => boolean;
}) {
  const [text, setText] = useState('');
  const add = () => {
    if (text.trim() && onAdd(text)) setText('');
  };
  return (
    <form
      className="flex items-center gap-2"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) add();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <TextField
        label={label}
        hideLabel
        placeholder={placeholder}
        maxLength={maxLength}
        value={text}
        onChange={setText}
      />
      <SmallButton disabled={!text.trim()} onClick={add}>
        添加
      </SmallButton>
    </form>
  );
}

export const AddButton = (props: {
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) => <SmallButton icon={Plus} {...props} />;

export function DeleteText({ onClick, label = '删除' }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="-mr-2 min-h-11 px-2 text-[13px] text-destructive"
    >
      {label}
    </button>
  );
}

/** 列表行右侧的「上移」「删除」。 */
export function RowActions({
  name,
  first,
  onUp,
  onRemove,
}: {
  name: string;
  first: boolean;
  onUp: () => void;
  onRemove: () => void;
}) {
  return (
    <span className="-mr-2 flex shrink-0 text-muted-foreground">
      <button
        type="button"
        aria-label={`上移${name}`}
        disabled={first}
        onClick={onUp}
        className="grid h-11 w-9 place-items-center disabled:opacity-30"
      >
        <ArrowUp className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        aria-label={`删除${name}`}
        onClick={onRemove}
        className="grid h-11 w-9 place-items-center"
      >
        <X className="size-4" aria-hidden />
      </button>
    </span>
  );
}

export function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="mt-4 rounded-2xl border border-border/70 bg-card px-3.5 py-3"
    >
      <div className="flex min-h-10 items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="py-12 text-center text-[13px] text-muted-foreground">{children}</p>
);

/** 数组的不可变小操作 */
export const replaceAt = <T,>(list: readonly T[], index: number, value: T): T[] =>
  list.map((item, at) => (at === index ? value : item));
export const removeAt = <T,>(list: readonly T[], index: number): T[] =>
  list.filter((_, at) => at !== index);
export function moveUp<T>(list: readonly T[], index: number): T[] {
  if (index <= 0) return [...list];
  const next = [...list];
  [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
  return next;
}
