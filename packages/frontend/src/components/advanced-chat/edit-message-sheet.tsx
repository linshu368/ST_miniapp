'use client';

import { useRef, useState, type CSSProperties } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import type { ChatMessage } from '@miniapp/shared';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import type { DisplayRuleRunner } from '@/lib/advanced-chat/display-rules';
import { countText, isValidRegex, replaceText } from '@/lib/advanced-chat/find-replace';
import { useTelegramBackButton } from '@/lib/telegram';
import { cn } from '@/lib/utils';

const MAX_CHARS = { user: 8_000, assistant: 65_536 } as const;

export interface MessageEdit {
  content: string;
  version: number;
  deleteFollowing: boolean;
}

/** 大世界卡改一条消息：整条原文都能改，能批量替换，也能连后面的一起删掉（布局照春水的手机版）。 */
export function EditMessageSheet({
  message,
  following,
  last,
  disabled,
  pending,
  error,
  viewportHeight,
  runner,
  onSave,
  onRegenerate,
  onClose,
}: {
  message: ChatMessage;
  /** 这一轮之后还有几条消息 */
  following: number;
  /** 是不是最后一轮 */
  last: boolean;
  disabled: boolean;
  pending: boolean;
  error: string;
  viewportHeight: number | null;
  runner: DisplayRuleRunner;
  onSave: (edit: MessageEdit) => void;
  onRegenerate: (edit: MessageEdit) => void;
  onClose: () => void;
}) {
  const mine = message.role === 'user';
  const title = mine ? '编辑我的消息' : '编辑角色回复';
  const [draft, setDraft] = useState(message.content);
  const [version] = useState(message.edit_version ?? 0);
  const [deleteFollowing, setDeleteFollowing] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const changed = draft !== message.content;
  const blocked = disabled || pending || !draft.trim() || draft.length > MAX_CHARS[message.role];
  const edit = { content: draft, version, deleteFollowing };
  const close = () => {
    if (!pending) onClose();
  };
  useTelegramBackButton(close, 'dialog');
  // 键盘弹起时 100dvh 不变，得按看得见的高度往上抬，底下的按钮才不会被挡住
  const visible = viewportHeight ? `${viewportHeight}px` : '100dvh';
  return (
    <Sheet open onOpenChange={(open) => !open && close()}>
      <SheetContent
        side="bottom"
        overlayClassName="backdrop-blur-none"
        style={{ '--visible': visible } as CSSProperties}
        className="bottom-[calc(100dvh-var(--visible))] flex h-[calc(var(--visible)*0.92)] flex-col rounded-t-3xl border-border bg-background pt-5 pc:h-[min(80dvh,44rem)]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          // 回复动辄几千字，先让人看清再点；自己说的话短，直接接着改
          if (mine) input.current?.focus();
        }}
        onInteractOutside={(event) => {
          // 改了一半误点到外面，不能白改
          if (changed) event.preventDefault();
        }}
      >
        <SheetTitle className="px-4 text-[16px] font-bold">{title}</SheetTitle>
        <SheetDescription className="sr-only">
          改完之后，对方接下来看到的也是新内容
        </SheetDescription>
        <div className="chat-scroll-area flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-3">
          <textarea
            ref={input}
            aria-label={title}
            value={draft}
            maxLength={MAX_CHARS[message.role]}
            readOnly={pending}
            onChange={(event) => setDraft(event.target.value)}
            className="chat-scroll-area min-h-[130px] w-full flex-1 resize-none rounded-xl border border-border bg-card px-3 py-2.5 text-[16px] leading-relaxed outline-none focus:border-primary/60"
          />
          {mine ? null : <FindReplace text={draft} runner={runner} onChange={setDraft} />}
        </div>
        <div className="border-t border-border/60 px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-1.5">
          {following ? (
            <Check
              label={`同时删除后面的 ${following} 条消息`}
              on={deleteFollowing}
              onChange={setDeleteFollowing}
            />
          ) : null}
          {error ? (
            <p role="alert" className="py-1 text-[12.5px] text-destructive">
              {error}
            </p>
          ) : null}
          <Actions
            // 我的话一改，这一轮的回复就对不上了：最后一轮可以只存，更早的删掉后面的就从这里重写
            saves={!mine || last || !deleteFollowing}
            regenerates={mine && (last || deleteFollowing)}
            blocked={blocked}
            unchanged={!changed && !deleteFollowing}
            pending={pending}
            onCancel={close}
            onSave={() => onSave(edit)}
            onRegenerate={() => onRegenerate(edit)}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Actions({
  saves,
  regenerates,
  blocked,
  unchanged,
  pending,
  onCancel,
  onSave,
  onRegenerate,
}: {
  saves: boolean;
  regenerates: boolean;
  blocked: boolean;
  unchanged: boolean;
  pending: boolean;
  onCancel: () => void;
  onSave: () => void;
  onRegenerate: () => void;
}) {
  return (
    <div className="flex justify-end gap-2 pt-1.5">
      <Button
        type="button"
        variant="ghost"
        className="min-h-11 px-4"
        disabled={pending}
        onClick={onCancel}
      >
        取消
      </Button>
      {saves ? (
        <Button
          type="button"
          variant={regenerates ? 'secondary' : 'default'}
          className="min-h-11 rounded-xl px-5"
          disabled={blocked || unchanged}
          onClick={onSave}
        >
          {pending ? <Loader2 className="mr-1 size-3.5 animate-spin" aria-hidden /> : null}
          {pending ? '保存中' : '保存'}
        </Button>
      ) : null}
      {regenerates ? (
        <Button
          type="button"
          className="min-h-11 rounded-xl px-5"
          disabled={blocked}
          onClick={onRegenerate}
        >
          重新生成
        </Button>
      ) : null}
    </div>
  );
}

function Check({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-[13.5px]">
      <input
        type="checkbox"
        checked={on}
        onChange={(event) => onChange(event.target.checked)}
        className="size-[18px] shrink-0 accent-[hsl(var(--primary))] dark:[color-scheme:dark]"
      />
      {label}
    </label>
  );
}

const FIELD =
  'h-11 w-full rounded-xl border border-border bg-card px-3 text-[16px] outline-none placeholder:text-[14px] placeholder:text-muted-foreground focus:border-primary/60';

function FindReplace({
  text,
  runner,
  onChange,
}: {
  text: string;
  runner: DisplayRuleRunner;
  onChange: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const [regex, setRegex] = useState(false);
  const [all, setAll] = useState(false);
  /** 上一次点「替换」的结果；再改动条件就清掉 */
  const [result, setResult] = useState('');
  const count = regex ? null : countText(text, find);
  const update = (apply: () => void) => {
    apply();
    setResult('');
  };
  const done = (next: string, replaced: string) => {
    if (next === text) return setResult('没找到');
    onChange(next);
    setResult(replaced);
  };
  const replace = () => {
    if (!regex)
      return done(replaceText(text, find, replacement, all), `已替换 ${all ? count : 1} 处`);
    if (!isValidRegex(find)) return setResult('正则写法不对');
    // 写得不好的正则能把页面卡死，放到有时限的 Worker 里跑
    const step = { pattern: find, flags: all ? 'g' : '', replacement, perLine: false };
    runner.run('edit', text, [step], (next) => done(next, '已替换'));
  };
  const hint = result || (find && count !== null ? (count ? `共 ${count} 处` : '没找到') : '');
  return (
    <div className="shrink-0 pb-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 items-center gap-1 text-[13.5px] text-muted-foreground"
      >
        <ChevronRight
          className={cn('size-4 transition-transform', open && 'rotate-90')}
          aria-hidden
        />
        查找与替换
      </button>
      {open ? (
        <div className="space-y-2">
          <input
            aria-label="查找"
            placeholder="查找"
            value={find}
            autoComplete="off"
            onChange={(event) => update(() => setFind(event.target.value))}
            className={FIELD}
          />
          <input
            aria-label="替换为"
            placeholder="替换为"
            value={replacement}
            autoComplete="off"
            onChange={(event) => update(() => setReplacement(event.target.value))}
            className={FIELD}
          />
          <div className="flex items-center gap-4">
            <Check label="正则" on={regex} onChange={(on) => update(() => setRegex(on))} />
            <Check label="全部替换" on={all} onChange={(on) => update(() => setAll(on))} />
            <span role="status" className="ml-auto text-[12.5px] text-muted-foreground">
              {hint}
            </span>
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 rounded-xl px-4"
              disabled={!find || count === 0}
              onClick={replace}
            >
              替换
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
