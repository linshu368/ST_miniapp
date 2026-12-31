'use client';

import type { ReactNode } from 'react';
import { CARD_MOD_SCOPES, type CardModScope } from '@miniapp/shared';
import { EditorSheet } from '@/components/advanced-editor/editor-sheet';
import { Button } from '@/components/ui/button';
import { useSetCardModScopeMutation } from '@/lib/api/card-mods';
import { cn } from '@/lib/utils';
import { SCOPE_NAME, scopeNote } from './mod-text';

export function RadioDot({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'size-5 shrink-0 rounded-full border-[1.5px] border-muted-foreground',
        on && 'border-[6px] border-primary'
      )}
    />
  );
}

export function RadioRow({
  on,
  title,
  note,
  disabled,
  onClick,
}: {
  on: boolean;
  title: string;
  note?: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-[58px] w-full items-center gap-3 text-left disabled:opacity-50"
    >
      <RadioDot on={on} />
      <span className="min-w-0">
        <strong className="block text-[15px] font-semibold">{title}</strong>
        {note ? <span className="block text-xs text-muted-foreground">{note}</span> : null}
      </span>
    </button>
  );
}

/** 点了就生效，不用再点一次确定。 */
export function ScopeSheet({
  id,
  current,
  sessionId,
  cardTitle,
  onClose,
}: {
  id: string;
  current: CardModScope | undefined;
  sessionId: string | null;
  cardTitle: string;
  onClose: () => void;
}) {
  const change = useSetCardModScopeMutation(sessionId);
  const set = (scope: CardModScope | null) => {
    if (scope === current) return onClose();
    change.mutate({ id, scope }, { onSuccess: onClose });
  };
  const title = current ? '换个范围' : '在哪里启用？';
  return (
    <EditorSheet title={title} onClose={onClose}>
      <div role="radiogroup" aria-label={title}>
        {CARD_MOD_SCOPES.filter((scope) => sessionId || scope === 'global').map((scope) => (
          <RadioRow
            key={scope}
            on={scope === current}
            title={SCOPE_NAME[scope]}
            note={scopeNote(scope, cardTitle)}
            disabled={change.isPending}
            onClick={() => set(scope)}
          />
        ))}
      </div>
      {sessionId ? null : (
        <p className="py-2 text-xs leading-relaxed text-muted-foreground">
          只想给某张卡或某段对话用，去聊天页的 MOD 里开。
        </p>
      )}
      {change.isError ? (
        <p role="alert" className="py-2 text-[13px] text-destructive">
          {change.error.message}
        </p>
      ) : null}
      {current ? (
        <Button
          type="button"
          variant="outline"
          className="mt-2 min-h-12 w-full rounded-xl bg-card"
          disabled={change.isPending}
          onClick={() => set(null)}
        >
          停用
        </Button>
      ) : null}
    </EditorSheet>
  );
}
