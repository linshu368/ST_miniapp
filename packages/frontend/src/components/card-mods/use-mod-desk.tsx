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
import { ModWriteSheet, type WriteTarget } from './mod-write-sheet';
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
  onWritten,
}: {
  /** 不在对话里时是 null，只能选全局 */
  chat: ModChat | null;
  cardTitle: string;
  /** 从编辑页回到哪里 */
  from: string;
  /** 在对话里写完一个：开着的去「生效中」看，没开的去「已拥有」 */
  onWritten?: (tab: 'active' | 'owned') => void;
}): ModDesk {
  const router = useRouter();
  const active = useActiveCardModsQuery(chat?.sessionId ?? null);
  const drop = useDropCardModMutation();
  const remove = useDeleteCardModMutation();
  const [choosing, setChoosing] = useState<CardModItem | null>(null);
  const [writing, setWriting] = useState<WriteTarget | null>(null);
  const [deleting, setDeleting] = useState<CardModItem | null>(null);
  const scopes = useMemo(
    () => new Map(active.data?.items.map(({ id, scope }) => [id, scope])),
    [active.data]
  );
  // 在对话里就地写，不离开对话；不在对话里的去整页的编辑页
  const write = (target: WriteTarget) => {
    rememberModOrigin(from);
    if (chat) setWriting(target);
    else router.push(cardModEditorPath(target.id, target));
  };
  return {
    scopeOf: (id) => scopes.get(id),
    choose: setChoosing,
    edit: ({ id }) => write({ id }),
    create: (onlyThisCard) => write({ id: createUuid(), fresh: true, onlyThisCard }),
    remove: setDeleting,
    drop: ({ id }) => drop.mutate(id),
    dropping: drop.isPending ? (drop.variables ?? null) : null,
    sheets: (
      <>
        {writing && chat ? (
          <ModWriteSheet
            key={writing.id}
            target={writing}
            chat={chat}
            onSaved={(enabled) => {
              setWriting(null);
              onWritten?.(enabled ? 'active' : 'owned');
            }}
            onClose={(wrote) => {
              setWriting(null);
              if (wrote && writing.fresh) onWritten?.('owned');
            }}
          />
        ) : null}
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
