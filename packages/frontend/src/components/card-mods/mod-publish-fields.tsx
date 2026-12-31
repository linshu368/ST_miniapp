'use client';

import { useState } from 'react';
import type { CardModCharacter, CardModScope, CreatorVisibility } from '@miniapp/shared';
import { Segmented } from '@/components/advanced-editor/choice-fields';
import { EditorSheet, SheetRow } from '@/components/advanced-editor/editor-sheet';
import {
  useActiveCardModsQuery,
  usePublishCardModMutation,
  useSetCardModScopeMutation,
} from '@/lib/api/card-mods';
import { useCharacterQuery, useCharactersQuery } from '@/lib/api/characters';
import { useCreatorCharactersQuery } from '@/lib/api/creator-characters';
import { GroupTitle, Loaded, Nothing, SearchBox } from './mod-lists';
import { SCOPE_NAME } from './mod-text';
import type { ModEditorEntry } from './paths';
import { RadioRow } from './scope-sheet';
import type { CardModEditorModel } from './use-card-mod-editor';

const LATER = '暂不';
const SCOPES = Object.keys(SCOPE_NAME) as CardModScope[];

export interface PublishChoice {
  visibility: CreatorVisibility;
  characterId: string | null;
  /** 顺手在哪里启用；null = 不动 */
  start: CardModScope | null;
}

/** 新做的默认只给自己用、在这段对话里马上开着：多数人就是想让眼前这段对话变个样。 */
export function usePublishForm(editor: CardModEditorModel, entry: ModEditorEntry) {
  const { item } = editor;
  const published = item?.state === 'ready';
  const chat = entry.chat ?? null;
  const here = useChatCard(chat?.characterId);
  const active = useActiveCardModsQuery(chat?.sessionId ?? null, Boolean(chat));
  const [visibility, setVisibility] = useState<CreatorVisibility>(
    published ? item.visibility : 'private'
  );
  const [forOne, setForOne] = useState(
    published ? item.character !== null : (entry.onlyThisCard ?? false)
  );
  const [picked, setPicked] = useState<CardModCharacter | null>(item?.character ?? null);
  const [chosen, setStart] = useState<CardModScope | null>(chat && !published ? 'session' : null);
  const [choosing, setChoosing] = useState(false);
  const card = picked ?? here;
  // 已经开着的不用再问，要换范围去「生效中」
  const canStart = Boolean(chat) && !active.data?.items.some(({ id }) => id === editor.id);
  const start = canStart ? chosen : null;
  const isPrivate = visibility === 'private';
  const name = isPrivate ? '保存' : published && item.visibility === 'public' ? '更新' : '发布';
  return {
    visibility,
    setVisibility,
    forOne,
    setForOne,
    card,
    setPicked,
    canStart,
    start,
    setStart,
    choosing,
    setChoosing,
    /** 按钮上写什么 */
    action: start ? `${name}并启用` : name === '保存' && published ? '保存修改' : name,
    /** 收起时一眼看清现在怎么设的 */
    summary: [
      isPrivate ? '私有' : '公开',
      forOne ? '专用' : '通用',
      canStart ? (start ? SCOPE_NAME[start] : '暂不启用') : '',
    ]
      .filter(Boolean)
      .join(' · '),
    /** 选了专用却还没挑卡时是 null，先请他挑 */
    choice: (): PublishChoice | null => {
      if (forOne && !card) {
        setChoosing(true);
        return null;
      }
      return { visibility, characterId: forOne ? card!.id : null, start };
    },
  };
}
export type PublishForm = ReturnType<typeof usePublishForm>;

export function PublishFields({ form }: { form: PublishForm }) {
  const { visibility, forOne, card, canStart, start } = form;
  return (
    <>
      <GroupTitle>可见性</GroupTitle>
      <div role="radiogroup" aria-label="可见性">
        <RadioRow
          on={visibility === 'private'}
          title="私有"
          note="只有自己看得到"
          onClick={() => form.setVisibility('private')}
        />
        <RadioRow
          on={visibility === 'public'}
          title="公开"
          note="进市场，所有人免费用"
          onClick={() => form.setVisibility('public')}
        />
      </div>
      <GroupTitle>给谁用</GroupTitle>
      <div role="radiogroup" aria-label="给谁用">
        <RadioRow
          on={!forOne}
          title="通用"
          note="所有大世界卡都能用"
          onClick={() => form.setForOne(false)}
        />
        <RadioRow
          on={forOne}
          title="专用"
          note={card ? `只在《${card.name}》里能搜到` : '只在一张卡里能搜到'}
          onClick={() => {
            form.setForOne(true);
            if (!card) form.setChoosing(true);
          }}
        />
      </div>
      {forOne && card ? (
        <button
          type="button"
          onClick={() => form.setChoosing(true)}
          className="min-h-11 pl-8 text-[13px] text-primary"
        >
          换一张卡
        </button>
      ) : null}
      {canStart ? (
        <>
          <GroupTitle>立即启用</GroupTitle>
          <div className="mt-2">
            <Segmented
              label="立即启用"
              options={[LATER, ...Object.values(SCOPE_NAME)]}
              value={start ? SCOPE_NAME[start] : LATER}
              onChange={(name) =>
                form.setStart(SCOPES.find((scope) => SCOPE_NAME[scope] === name) ?? null)
              }
            />
          </div>
        </>
      ) : null}
      {form.choosing ? (
        <CardPicker
          current={card?.id ?? null}
          onClose={() => {
            form.setChoosing(false);
            if (!card) form.setForOne(false);
          }}
          onPick={(next) => {
            form.setPicked(next);
            form.setForOne(true);
            form.setChoosing(false);
          }}
        />
      ) : null}
    </>
  );
}

/** 先把草稿存上，再发布，再按选的范围启用。返回没成的原因，成了是 null。 */
export function usePublish(editor: CardModEditorModel, sessionId: string | null) {
  const send = usePublishCardModMutation();
  const enable = useSetCardModScopeMutation(sessionId);
  const [busy, setBusy] = useState(false);
  const publish = async (choice: PublishChoice): Promise<string | null> => {
    setBusy(true);
    try {
      if (!(await editor.flush())) throw new Error('还没存上，稍后再试');
      const { mod } = await send.mutateAsync({
        id: editor.id,
        body: {
          expected_revision: editor.session.getState().item!.revision,
          visibility: choice.visibility,
          character_id: choice.characterId,
        },
      });
      editor.session.accept(mod);
      if (choice.start) await enable.mutateAsync({ id: editor.id, scope: choice.start });
      return null;
    } catch (cause) {
      return cause instanceof Error ? cause.message : '没成功，再试一次吧';
    } finally {
      setBusy(false);
    }
  };
  return { publish, busy };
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
