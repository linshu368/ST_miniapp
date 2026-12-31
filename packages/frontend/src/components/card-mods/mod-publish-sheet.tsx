'use client';

import { useState } from 'react';
import type { CardModCharacter, CardModScope, CreatorVisibility } from '@miniapp/shared';
import { Segmented } from '@/components/advanced-editor/choice-fields';
import { EditorSheet, SheetRow } from '@/components/advanced-editor/editor-sheet';
import { Button } from '@/components/ui/button';
import { usePublishCardModMutation, useSetCardModScopeMutation } from '@/lib/api/card-mods';
import { useCharacterQuery, useCharactersQuery } from '@/lib/api/characters';
import { useCreatorCharactersQuery } from '@/lib/api/creator-characters';
import { GroupTitle, Loaded, Nothing, SearchBox } from './mod-lists';
import { SCOPE_NAME } from './mod-text';
import type { ModEditorEntry } from './paths';
import { RadioRow } from './scope-sheet';
import type { CardModEditorModel } from './use-card-mod-editor';

const LATER = '暂不';
const START_OPTIONS = [LATER, ...Object.values(SCOPE_NAME)];

/** 发布 = 把草稿变成正在用的内容；私有也走这里，区别只是进不进市场。 */
export function ModPublishSheet({
  editor,
  entry,
  onDone,
  onClose,
}: {
  editor: CardModEditorModel;
  entry: ModEditorEntry;
  onDone: () => void;
  onClose: () => void;
}) {
  const { item } = editor;
  const published = item?.state === 'ready';
  const chat = entry.chat ?? null;
  const here = useChatCard(chat?.characterId);
  const [visibility, setVisibility] = useState<CreatorVisibility>(
    published ? item.visibility : 'public'
  );
  const [forOne, setForOne] = useState(published ? item.character !== null : entry.onlyThisCard);
  const [picked, setPicked] = useState<CardModCharacter | null>(item?.character ?? null);
  const [start, setStart] = useState(LATER);
  const [choosing, setChoosing] = useState(false);
  const { publish, busy, error } = usePublish(editor, chat?.sessionId ?? null, onDone);
  const card = picked ?? here;

  const submit = () => {
    if (forOne && !card) return setChoosing(true);
    void publish({ visibility, characterId: forOne ? card!.id : null, start });
  };
  const label =
    visibility === 'private' ? '保存 MOD' : forOne ? '发布为专用 MOD' : '发布为通用 MOD';
  return (
    <EditorSheet title="发布设置" onClose={onClose}>
      <GroupTitle>可见性</GroupTitle>
      <div role="radiogroup" aria-label="可见性">
        <RadioRow
          on={visibility === 'private'}
          title="私有"
          note="只有自己看得到"
          onClick={() => setVisibility('private')}
        />
        <RadioRow
          on={visibility === 'public'}
          title="公开"
          note="进市场，所有人免费用"
          onClick={() => setVisibility('public')}
        />
      </div>
      <GroupTitle>给谁用</GroupTitle>
      <div role="radiogroup" aria-label="给谁用">
        <RadioRow
          on={!forOne}
          title="通用"
          note="所有大世界卡都能用"
          onClick={() => setForOne(false)}
        />
        <RadioRow
          on={Boolean(forOne)}
          title="专用"
          note={card ? `只在《${card.name}》里能搜到` : '只在一张卡里能搜到'}
          onClick={() => {
            setForOne(true);
            if (!card) setChoosing(true);
          }}
        />
      </div>
      {forOne && card ? (
        <button
          type="button"
          onClick={() => setChoosing(true)}
          className="min-h-11 pl-8 text-[13px] text-primary"
        >
          换一张卡
        </button>
      ) : null}
      {chat ? (
        <>
          <GroupTitle>立即启用</GroupTitle>
          <div className="mt-2">
            <Segmented label="立即启用" options={START_OPTIONS} value={start} onChange={setStart} />
          </div>
        </>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        className="mt-4 min-h-12 w-full rounded-xl"
        disabled={busy}
        onClick={submit}
      >
        {busy ? (visibility === 'private' ? '正在保存…' : '正在发布…') : label}
      </Button>
      {choosing ? (
        <CardPicker
          current={card?.id ?? null}
          onClose={() => {
            setChoosing(false);
            if (!card) setForOne(false);
          }}
          onPick={(next) => {
            setPicked(next);
            setForOne(true);
            setChoosing(false);
          }}
        />
      ) : null}
    </EditorSheet>
  );
}

/** 先把草稿存上，再发布，再按选的范围启用；哪一步没成都停在弹层里说明。 */
function usePublish(editor: CardModEditorModel, sessionId: string | null, onDone: () => void) {
  const send = usePublishCardModMutation();
  const enable = useSetCardModScopeMutation(sessionId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const publish = async (choice: {
    visibility: CreatorVisibility;
    characterId: string | null;
    start: string;
  }) => {
    setBusy(true);
    setError('');
    try {
      if (!(await editor.flush())) throw new Error('草稿还没存上，稍后再试');
      const { mod } = await send.mutateAsync({
        id: editor.id,
        body: {
          expected_revision: editor.session.getState().item!.revision,
          visibility: choice.visibility,
          character_id: choice.characterId,
        },
      });
      editor.session.accept(mod);
      const scope = (Object.keys(SCOPE_NAME) as CardModScope[]).find(
        (key) => SCOPE_NAME[key] === choice.start
      );
      if (scope) await enable.mutateAsync({ id: editor.id, scope });
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '没发布成功，再试一次吧');
      setBusy(false);
    }
  };
  return { publish, busy, error };
}

/** 从对话里来的，默认就是那张卡 */
function useChatCard(characterId: string | undefined): CardModCharacter | null {
  const { data } = useCharacterQuery(characterId);
  return data ? { id: data.character.id, name: data.character.name } : null;
}

const SHOWN = 40;
/** 自己做的排前面，再是大厅里公开的大世界卡。 */
function CardPicker({
  current,
  onPick,
  onClose,
}: {
  current: string | null;
  onPick: (card: CardModCharacter) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const mine = useCreatorCharactersQuery();
  const worlds = useCharactersQuery('recommended', true, true);
  const word = search.trim().toLowerCase();
  return (
    <EditorSheet title="专用于哪张卡" focusFirst={false} onClose={onClose}>
      <div className="mb-1.5 flex">
        <SearchBox label="搜索大世界卡" placeholder="搜名称" value={search} onChange={setSearch} />
      </div>
      <Loaded query={worlds}>
        {({ characters }) => {
          const own = (mine.data?.characters ?? []).filter(
            ({ card_format, state }) => card_format === 'advanced' && state === 'ready'
          );
          const cards = new Map([...own, ...characters].map(({ id, name }) => [id, { id, name }]));
          const found = [...cards.values()].filter(({ name }) => name.toLowerCase().includes(word));
          if (!found.length) return <Nothing>没有找到</Nothing>;
          return found.slice(0, SHOWN).map((card) => (
            <SheetRow key={card.id} selected={card.id === current} onClick={() => onPick(card)}>
              {card.name}
            </SheetRow>
          ));
        }}
      </Loaded>
    </EditorSheet>
  );
}
