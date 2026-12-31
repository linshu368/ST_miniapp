'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { CardModItem, CardModScope } from '@miniapp/shared';
import {
  useActiveCardModsQuery,
  useDeleteCardModMutation,
  useDropCardModMutation,
} from '@/lib/api/card-mods';
import { createUuid } from '@/lib/uuid';
import { DeleteModDialog } from './delete-mod-dialog';
import { cardModEditorPath, rememberModOrigin, type ModChat } from './paths';
import { ScopeSheet } from './scope-sheet';

/** 列表里每一条能做的事。弹层、市场页、创作页三处共用。 */
export interface ModDesk {
  /** 现在在哪个范围开着；没开是 undefined */
  scopeOf: (id: string) => CardModScope | undefined;
  /** 选范围，也用来换范围、停用 */
  choose: (item: CardModItem) => void;
  edit: (item: CardModItem) => void;
  create: (onlyThisCard?: boolean) => void;
  remove: (item: CardModItem) => void;
  /** 别人的 MOD 移出已拥有 */
  drop: (item: CardModItem) => void;
  dropping: string | null;
  sheets: ReactNode;
}

export function useModDesk({
  chat,
  cardTitle,
  from,
}: {
  /** 不在对话里时是 null，只能选全局 */
  chat: ModChat | null;
  cardTitle: string;
  /** 从编辑页回到哪里 */
  from: string;
}): ModDesk {
  const router = useRouter();
  const active = useActiveCardModsQuery(chat?.sessionId ?? null);
  const drop = useDropCardModMutation();
  const remove = useDeleteCardModMutation();
  const [choosing, setChoosing] = useState<CardModItem | null>(null);
  const [deleting, setDeleting] = useState<CardModItem | null>(null);
  const scopes = useMemo(
    () => new Map(active.data?.items.map(({ id, scope }) => [id, scope])),
    [active.data]
  );
  const open = (path: string) => {
    rememberModOrigin(from);
    router.push(path);
  };
  return {
    scopeOf: (id) => scopes.get(id),
    choose: setChoosing,
    edit: ({ id }) => open(cardModEditorPath(id, { chat })),
    create: (onlyThisCard) =>
      open(cardModEditorPath(createUuid(), { chat, fresh: true, onlyThisCard })),
    remove: setDeleting,
    drop: ({ id }) => drop.mutate(id),
    dropping: drop.isPending ? (drop.variables ?? null) : null,
    sheets: (
      <>
        {choosing ? (
          <ScopeSheet
            id={choosing.id}
            current={scopes.get(choosing.id)}
            sessionId={chat?.sessionId ?? null}
            cardTitle={cardTitle}
            onClose={() => setChoosing(null)}
          />
        ) : null}
        <DeleteModDialog
          target={deleting}
          pending={remove.isPending}
          failed={remove.isError}
          onClose={() => {
            remove.reset();
            setDeleting(null);
          }}
          onConfirm={(id) => remove.mutate(id, { onSuccess: () => setDeleting(null) })}
        />
      </>
    ),
  };
}
