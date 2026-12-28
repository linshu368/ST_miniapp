'use client';

import { useMemo, useRef, useState } from 'react';
import type { AdvancedWorldBookEntry, AdvancedWorldBookGroup } from '@miniapp/shared';
import { Button } from '@/components/ui/button';
import { saveJsonFile } from './save-file';
import { exportWorldBook, parseWorldBook } from '@/lib/advanced-card/world-book-json';
import { newWorldBookEntry } from '@/lib/advanced-card/world-book-trigger';
import { createUuid } from '@/lib/uuid';
import { EditorSheet, SheetRow } from './editor-sheet';
import { AddButton, Empty, removeAt, replaceAt, SmallButton, TextField } from './fields';
import type { AdvancedEditorModel } from './use-advanced-editor';
import { WorldBookRow, type WorldBookRowActions } from './world-book-entry';

const groupIdOf = (entry: AdvancedWorldBookEntry) =>
  typeof entry.categoryId === 'string' ? entry.categoryId : '';
const withGroup = ({ categoryId: _old, ...entry }: AdvancedWorldBookEntry, id: string) =>
  (id ? { ...entry, categoryId: id } : entry) as AdvancedWorldBookEntry;

interface Section {
  group: AdvancedWorldBookGroup | null;
  rows: Array<{ entry: AdvancedWorldBookEntry; index: number }>;
}

/** 按分组排好，搜索时只留命中的；没分组的放最后。行号是原来的位置，改和删都靠它。 */
function groupRows(
  entries: AdvancedWorldBookEntry[],
  groups: AdvancedWorldBookGroup[],
  query: string
): Section[] {
  const word = query.trim().toLowerCase();
  const matches = ({ name, content, triggerExpression, keys }: AdvancedWorldBookEntry) =>
    [name, content, triggerExpression, ...keys].some((text) => text.toLowerCase().includes(word));
  const byGroup = new Map<string, Section['rows']>(groups.map(({ id }) => [id, []]));
  const rest: Section['rows'] = [];
  entries.forEach((entry, index) => {
    if (!word || matches(entry)) (byGroup.get(groupIdOf(entry)) ?? rest).push({ entry, index });
  });
  return [
    ...groups.map((group) => ({ group, rows: byGroup.get(group.id) ?? [] })),
    { group: null, rows: rest },
  ].filter(({ group, rows }) => rows.length || (group && !word));
}

type Panel =
  | { kind: 'group'; indexes: number[] }
  | { kind: 'name'; group: AdvancedWorldBookGroup | null }
  | null;

export function WorldBookSection({
  editor,
  notify,
}: {
  editor: AdvancedEditorModel;
  notify: (text: string) => void;
}) {
  const { world_book: entries, world_book_groups: groups } = editor.content.prompt;
  const { update, patchPrompt } = editor;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<number> | null>(null);
  const [panel, setPanel] = useState<Panel>(null);

  // 传给每一行的回调不能变，否则改一个字整列重画；所以从最新内容里取，不用渲染时的值
  const actions = useMemo<WorldBookRowActions>(() => {
    const change = (recipe: (list: AdvancedWorldBookEntry[]) => AdvancedWorldBookEntry[]) =>
      update((content) => ({
        ...content,
        prompt: { ...content.prompt, world_book: recipe(content.prompt.world_book) },
      }));
    return {
      onToggleOpen: (index) => setOpen((current) => (current === index ? null : index)),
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
    };
  }, [update]);

  const sections = useMemo(() => groupRows(entries, groups, query), [entries, groups, query]);

  const addEntry = () => {
    patchPrompt({ world_book: [...entries, newWorldBookEntry(`条目 ${entries.length + 1}`)] });
    setQuery('');
    setOpen(entries.length);
  };
  const editSelected = (recipe: (entry: AdvancedWorldBookEntry) => AdvancedWorldBookEntry) =>
    patchPrompt({
      world_book: entries.map((entry, index) => (selection?.has(index) ? recipe(entry) : entry)),
    });

  return (
    <div>
      <WorldBookToolbar
        editor={editor}
        notify={notify}
        selecting={selection !== null}
        onSelect={() => {
          setOpen(null);
          setSelection(selection ? null : new Set());
        }}
        onAddGroup={() => setPanel({ kind: 'name', group: null })}
        onAddEntry={addEntry}
      />
      {entries.length > 5 || query ? (
        <div className="mt-3">
          <TextField
            label="搜索世界书"
            hideLabel
            placeholder="搜索关键词或内容"
            value={query}
            onChange={setQuery}
          />
        </div>
      ) : null}
      {entries.length || groups.length ? null : <Empty>暂无世界书条目</Empty>}
      {sections.map(({ group, rows }) => (
        <GroupRows
          key={group?.id ?? 'none'}
          group={group}
          rows={rows}
          titled={groups.length > 0}
          open={open}
          selection={selection}
          actions={actions}
          onEditGroup={() => setPanel({ kind: 'name', group })}
        />
      ))}
      {selection ? (
        <SelectionBar
          count={selection.size}
          onEnable={(enabled) => editSelected((entry) => ({ ...entry, enabled }))}
          onGroup={() => setPanel({ kind: 'group', indexes: [...selection] })}
          onRemove={() => {
            patchPrompt({ world_book: entries.filter((_, index) => !selection.has(index)) });
            setSelection(null);
          }}
        />
      ) : null}
      <GroupPanels
        panel={panel}
        editor={editor}
        onClose={() => setPanel(null)}
        onMoved={() => setSelection((current) => current && new Set())}
      />
    </div>
  );
}

function GroupRows({
  group,
  rows,
  titled,
  open,
  selection,
  actions,
  onEditGroup,
}: Section & {
  titled: boolean;
  open: number | null;
  selection: ReadonlySet<number> | null;
  actions: WorldBookRowActions;
  onEditGroup: () => void;
}) {
  return (
    <section aria-label={group?.name || '未分组'} className="mt-4">
      {titled ? (
        <h3 className="flex min-h-9 items-center justify-between text-[13px] font-semibold">
          {group ? (
            <button
              type="button"
              aria-label={`编辑分组${group.name}`}
              onClick={onEditGroup}
              className="min-h-9 truncate text-left"
            >
              {group.name}
            </button>
          ) : (
            '未分组'
          )}
          <span className="font-normal text-muted-foreground">{rows.length}</span>
        </h3>
      ) : null}
      <ul>
        {rows.map(({ entry, index }) => (
          <WorldBookRow
            key={index}
            entry={entry}
            index={index}
            open={open === index}
            selected={selection ? selection.has(index) : null}
            group={open === index ? group : null}
            actions={actions}
          />
        ))}
      </ul>
    </section>
  );
}

function WorldBookToolbar({
  editor,
  notify,
  selecting,
  onSelect,
  onAddGroup,
  onAddEntry,
}: {
  editor: AdvancedEditorModel;
  notify: (text: string) => void;
  selecting: boolean;
  onSelect: () => void;
  onAddGroup: () => void;
  onAddEntry: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const { world_book: entries, world_book_groups: groups } = editor.content.prompt;
  const importFile = async (file: File) => {
    try {
      const book = parseWorldBook(await file.text());
      const known = new Set(groups.map(({ id }) => id));
      editor.patchPrompt({
        world_book: [...entries, ...book.entries],
        world_book_groups: [...groups, ...book.groups.filter(({ id }) => !known.has(id))],
      });
      notify(`已导入 ${book.entries.length} 条`);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : '没能导入，再试一次吧');
    }
  };
  const exportFile = async () => {
    const title = editor.content.info.title || '未命名';
    const done = await saveJsonFile(`${title} 世界书`, exportWorldBook(title, entries, groups));
    if (done === 'copied') notify('已复制到剪贴板');
    if (done === 'failed') notify('没能导出，再试一次吧');
  };
  return (
    <>
      <div className="flex min-h-9 items-center gap-2">
        <h2 className="text-[15px] font-semibold">内联世界书条目</h2>
        <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">
          {entries.length}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <AddButton onClick={onAddEntry}>添加条目</AddButton>
        <AddButton onClick={onAddGroup}>添加分组</AddButton>
        <SmallButton onClick={() => picker.current?.click()}>导入 JSON</SmallButton>
        {entries.length ? (
          <>
            <SmallButton onClick={() => void exportFile()}>导出 JSON</SmallButton>
            <SmallButton onClick={onSelect}>{selecting ? '完成' : '选择'}</SmallButton>
          </>
        ) : null}
      </div>
      <input
        ref={picker}
        type="file"
        accept=".json,application/json"
        aria-label="选择世界书文件"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void importFile(file);
        }}
      />
    </>
  );
}

function SelectionBar({
  count,
  onEnable,
  onGroup,
  onRemove,
}: {
  count: number;
  onEnable: (enabled: boolean) => void;
  onGroup: () => void;
  onRemove: () => void;
}) {
  const none = count === 0;
  return (
    <div
      role="toolbar"
      aria-label="批量操作"
      className="sticky bottom-20 z-10 mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-primary/30 bg-card p-2.5 shadow-lg"
    >
      <span className="px-1 text-xs text-muted-foreground">已选 {count}</span>
      <SmallButton disabled={none} onClick={() => onEnable(true)}>
        启用
      </SmallButton>
      <SmallButton disabled={none} onClick={() => onEnable(false)}>
        停用
      </SmallButton>
      <SmallButton disabled={none} onClick={onGroup}>
        分组
      </SmallButton>
      <SmallButton disabled={none} onClick={onRemove}>
        删除
      </SmallButton>
    </div>
  );
}

function GroupPanels({
  panel,
  editor,
  onClose,
  onMoved,
}: {
  panel: Panel;
  editor: AdvancedEditorModel;
  onClose: () => void;
  onMoved: () => void;
}) {
  const { world_book: entries, world_book_groups: groups } = editor.content.prompt;
  if (!panel) return null;
  if (panel.kind === 'name')
    return (
      <GroupNameSheet
        group={panel.group}
        onClose={onClose}
        onSave={(name) => {
          const { group } = panel;
          editor.patchPrompt({
            world_book_groups: group
              ? groups.map((item) => (item.id === group.id ? { ...item, name } : item))
              : [...groups, { id: createUuid(), name }],
          });
          onClose();
        }}
        onRemove={() => {
          const id = panel.group?.id;
          // 只删分组，条目回到未分组
          editor.patchPrompt({
            world_book_groups: groups.filter((item) => item.id !== id),
            world_book: entries.map((entry) =>
              groupIdOf(entry) === id ? withGroup(entry, '') : entry
            ),
          });
          onClose();
        }}
      />
    );
  const targets = new Set(panel.indexes);
  const current =
    panel.indexes.length === 1 ? groupIdOf(entries[panel.indexes[0]!] ?? entries[0]!) : null;
  const move = (id: string) => {
    editor.patchPrompt({
      world_book: entries.map((entry, index) =>
        targets.has(index) ? withGroup(entry, id) : entry
      ),
    });
    onMoved();
    onClose();
  };
  return (
    <EditorSheet title="分组" onClose={onClose}>
      <SheetRow selected={current === ''} onClick={() => move('')}>
        未分组
      </SheetRow>
      {groups.map((group) => (
        <SheetRow key={group.id} selected={current === group.id} onClick={() => move(group.id)}>
          {group.name}
        </SheetRow>
      ))}
    </EditorSheet>
  );
}

function GroupNameSheet({
  group,
  onClose,
  onSave,
  onRemove,
}: {
  group: AdvancedWorldBookGroup | null;
  onClose: () => void;
  onSave: (name: string) => void;
  onRemove: () => void;
}) {
  const [name, setName] = useState(group?.name ?? '');
  return (
    <EditorSheet title={group ? '分组' : '添加分组'} onClose={onClose}>
      <TextField
        label="分组名称"
        hideLabel
        placeholder="分组名称"
        value={name}
        onChange={setName}
      />
      <Button
        type="button"
        disabled={!name.trim()}
        className="mt-3 min-h-12 w-full rounded-xl"
        onClick={() => onSave(name.trim())}
      >
        确定
      </Button>
      {group ? (
        <Button
          type="button"
          variant="ghost"
          className="mt-1 min-h-11 w-full text-destructive"
          onClick={onRemove}
        >
          删除分组
        </Button>
      ) : null}
    </EditorSheet>
  );
}
