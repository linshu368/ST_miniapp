'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { creatorTestMissingFields, type CharacterDraft } from '@miniapp/shared';
import { useCreatorCharacterQuery } from '@/lib/api/creator-characters';
import { useOpenCreatorTestSessionMutation } from '@/lib/api/creator-test';
import {
  initialCharacterEditorDraft,
  loadCharacterDraft,
} from '@/components/creation/character-editor-draft';

export type CreatorTestField =
  | 'name'
  | 'description'
  | 'opening'
  | 'background'
  | 'preset'
  | 'statusBar';
const FIELDS: CreatorTestField[] = [
  'name',
  'description',
  'opening',
  'background',
  'preset',
  'statusBar',
];
export const CREATOR_TEST_FIELD_LABELS: Record<CreatorTestField, string> = {
  name: '名称',
  description: '描述',
  opening: '开场白',
  background: '背景',
  preset: '预设',
  statusBar: '状态栏',
};

/** 只用来比较「这次和上次试的是不是一样」，不需要抗碰撞。 */
function digest(value: unknown): string {
  const text = JSON.stringify(value) ?? '';
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1)
    hash = (hash * 33 + text.charCodeAt(index)) | 0;
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

function fingerprint(draft: CharacterDraft): Record<CreatorTestField, string> {
  const files = (items: CharacterDraft['backgroundFiles']) =>
    items.map((file) => [file.name, file.content]);
  return {
    name: digest(draft.name),
    description: digest(draft.description),
    opening: digest(draft.opening),
    background: digest([draft.background, files(draft.backgroundFiles)]),
    preset: digest([draft.preset, draft.selectedPresetIds, files(draft.presetFiles)]),
    statusBar: digest(draft.statusBar ?? null),
  };
}

interface OpenedSnapshot {
  sessionId: string;
  fields: Record<CreatorTestField, string>;
}
const SNAPSHOT_KEY = (characterId: string) => `st_miniapp_creator_test_opened:${characterId}`;

function readOpened(characterId: string): OpenedSnapshot | null {
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_KEY(characterId));
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (!value || typeof value !== 'object') return null;
    const record = value as Partial<OpenedSnapshot>;
    return typeof record.sessionId === 'string' &&
      record.fields &&
      typeof record.fields === 'object'
      ? (record as OpenedSnapshot)
      : null;
  } catch {
    return null;
  }
}

function writeOpened(characterId: string, value: OpenedSnapshot): void {
  try {
    window.localStorage.setItem(SNAPSHOT_KEY(characterId), JSON.stringify(value));
  } catch {
    // 存不下只影响下次的「改了哪些」提示
  }
}

/** 编辑页当前内容：本机草稿优先（编辑页正在改的那份），没有就用服务端存的。 */
function useEditorDraft(characterId: string) {
  const detail = useCreatorCharacterQuery(characterId);
  const character = detail.data?.character;
  const [draft, setDraft] = useState<CharacterDraft | null>(null);
  useEffect(() => {
    if (!character || draft) return;
    let cancelled = false;
    void loadCharacterDraft({
      ownerId: character.owner_user_id,
      draftId: characterId,
      characterId,
    })
      .catch(() => null)
      .then((local) => {
        if (!cancelled) setDraft(local?.draft ?? initialCharacterEditorDraft(character).draft);
      });
    return () => {
      cancelled = true;
    };
  }, [character, characterId, draft]);
  return { detail, character, draft };
}

/**
 * 试聊这一段的身份：进页就「接着聊」（卡内容换成编辑页当前的），记下这次试的内容，
 * 下次进来能说出「改了哪些」；清空 = 从头再聊。
 */
export function useCreatorTestSession(characterId: string) {
  const { detail, character, draft } = useEditorDraft(characterId);
  const open = useOpenCreatorTestSessionMutation(characterId);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [changed, setChanged] = useState<CreatorTestField[]>([]);
  const [attempt, setAttempt] = useState(0);
  const openedFor = useRef<number | null>(null);
  const missing = useMemo(() => (draft ? creatorTestMissingFields(draft) : []), [draft]);

  const remember = useCallback(
    (id: string, value: CharacterDraft) => {
      writeOpened(characterId, { sessionId: id, fields: fingerprint(value) });
      setSessionId(id);
    },
    [characterId]
  );

  useEffect(() => {
    if (!draft || missing.length > 0 || openedFor.current === attempt) return;
    openedFor.current = attempt;
    const previous = readOpened(characterId);
    open.mutate(
      { draft, restart: false },
      {
        onSuccess: ({ session }) => {
          const now = fingerprint(draft);
          setChanged(
            previous?.sessionId === session.id
              ? FIELDS.filter((field) => previous.fields[field] !== now[field])
              : []
          );
          remember(session.id, draft);
        },
      }
    );
    // open 每次渲染都是新引用；只在内容就绪或重试时打开
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, missing.length, attempt, characterId, remember]);

  /** 从头再聊：旧的一段作废，开一段新的（卡内容同样是编辑页当前的）。 */
  const restart = useCallback(async () => {
    if (!draft) return;
    const { session } = await open.mutateAsync({ draft, restart: true });
    setChanged([]);
    remember(session.id, draft);
  }, [draft, open, remember]);

  const retry = useCallback(() => {
    open.reset();
    if (detail.isError) void detail.refetch();
    setAttempt((value) => value + 1);
  }, [detail, open]);

  const error = detail.isError
    ? detail.error?.message || '角色资料没读到，再试一次'
    : open.isError && !sessionId
      ? open.error?.message || '试聊没打开，再试一次'
      : null;

  return {
    character,
    draft,
    missing,
    sessionId,
    changed,
    dismissChanged: () => setChanged([]),
    restart,
    restarting: open.isPending && sessionId !== null,
    /** 会话在别处被清掉了：重新打开一段 */
    reopen: retry,
    retry,
    error,
  };
}
