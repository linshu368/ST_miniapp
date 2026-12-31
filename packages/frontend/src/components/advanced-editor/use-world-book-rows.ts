import { useMemo, useRef, type Dispatch, type DragEvent, type SetStateAction } from 'react';
import type { AdvancedWorldBookEntry, AdvancedWorldBookGroup } from '@miniapp/shared';
import { removeAt, replaceAt } from './fields';
import type { AdvancedEditorModel } from './use-advanced-editor';
import type { WorldBookRowActions } from './world-book-entry';

/** 拖动时带着原来的行号；别的东西拖进来不认 */
const DRAG_TYPE = 'application/x-world-book-row';
export const groupIdOf = (entry: AdvancedWorldBookEntry) =>
  typeof entry.categoryId === 'string' ? entry.categoryId : '';

export function draggedRow(event: DragEvent): number | null {
  const raw = event.dataTransfer.getData(DRAG_TYPE);
  if (!raw) return null;
  event.preventDefault();
  return Number(raw);
}

/** 把一条挪到另一条前面，顺便归到那边的分组；`to` 等于总数就是放到最后。 */
export function moveEntry(
  list: readonly AdvancedWorldBookEntry[],
  from: number,
  to: number,
  groupId: string
): AdvancedWorldBookEntry[] {
  const moved = list[from];
  if (!moved) return [...list];
  const { categoryId: _old, ...rest } = moved;
  const entry = (groupId ? { ...rest, categoryId: groupId } : rest) as AdvancedWorldBookEntry;
  const next = list.filter((_, index) => index !== from);
  next.splice(from < to ? to - 1 : to, 0, entry);
  return next;
}

export type Panel =
  | { kind: 'group'; indexes: number[] }
  | { kind: 'name'; group: AdvancedWorldBookGroup | null }
  | null;

interface ListState {
  setOpen: Dispatch<SetStateAction<number | null>>;
  setSelection: Dispatch<SetStateAction<ReadonlySet<number> | null>>;
  setPanel: Dispatch<SetStateAction<Panel>>;
}

export function useRowActions(
  update: AdvancedEditorModel['update'],
  wide: boolean,
  { setOpen, setSelection, setPanel }: ListState
): WorldBookRowActions {
  const beside = useRef(wide);
  beside.current = wide;
  // 传给每一行的回调不能变，否则改一个字整列重画；所以从最新内容里取，不用渲染时的值
  return useMemo<WorldBookRowActions>(() => {
    const change = (recipe: (list: AdvancedWorldBookEntry[]) => AdvancedWorldBookEntry[]) =>
      update((content) => ({
        ...content,
        prompt: { ...content.prompt, world_book: recipe(content.prompt.world_book) },
      }));
    return {
      // 电脑上内容固定开在右边，再点一次不收起
      onToggleOpen: (index) =>
        setOpen((current) => (current === index && !beside.current ? null : index)),
      onChange: (index, entry) => change((list) => replaceAt(list, index, entry)),
      onRemove: (index) => {
        setOpen(null);
        change((list) => removeAt(list, index));
      },
      onPickGroup: (index) => setPanel({ kind: 'group', indexes: [index] }),
      onSelect: (index) =>
        setSelection((current) => {
          const next = new Set(current);
          if (!next.delete(index)) next.add(index);
          return next;
        }),
      onDragStart: (index, event) => {
        event.dataTransfer.setData(DRAG_TYPE, String(index));
        event.dataTransfer.effectAllowed = 'move';
        const row = event.currentTarget.closest('li');
        if (row) event.dataTransfer.setDragImage(row, 12, 20);
      },
      onDropBefore: (index, event) => {
        const from = draggedRow(event);
        if (from === null || from === index) return;
        change((list) => moveEntry(list, from, index, groupIdOf(list[index]!)));
        setOpen(from < index ? index - 1 : index);
      },
    };
  }, [update, setOpen, setSelection, setPanel]);
}
