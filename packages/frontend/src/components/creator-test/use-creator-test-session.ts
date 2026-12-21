'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { creatorTestMissingFields, type CharacterDraft } from '@miniapp/shared';
import { useOpenCreatorTestSessionMutation } from '@/lib/api/creator-test';
import { useCreatorTestDraft } from './use-creator-test-draft';

export type CreatorTestField =
  | 'name'
  | 'description'
  | 'opening'
  | 'background'
  | 'preset'
  | 'replyGuide'
  | 'statusBar';
const FIELDS: CreatorTestField[] = [
  'name',
  'description',
  'opening',
  'background',
  'preset',
  'replyGuide',
  'statusBar',
];
export const CREATOR_TEST_FIELD_LABELS: Record<CreatorTestField, string> = {
  name: '名称',
  description: '描述',
  opening: '开场白',
  background: '背景',
  preset: '预设',
  replyGuide: '回复要求',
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

type Fingerprint = Record<CreatorTestField, string>;

function fingerprint(draft: CharacterDraft): Fingerprint {
  const files = (items: CharacterDraft['backgroundFiles']) =>
    items.map((file) => [file.name, file.content]);
  return {
    name: digest(draft.name),
    description: digest(draft.description),
    opening: digest(draft.opening),
    background: digest([draft.background, files(draft.backgroundFiles)]),
    preset: digest([draft.preset, draft.selectedPresetIds, files(draft.presetFiles)]),
    replyGuide: digest(draft.replyGuide?.trim() ?? ''),
    statusBar: digest(draft.statusBar ?? null),
  };
}

interface OpenedSnapshot {
  sessionId: string;
  fields: Fingerprint;
  /** 这一段开头时的开场白：开场白只在开头出现，改了要从头再聊才看得到 */
  opening?: string;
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
      ? // 回复要求上线前记下的那段没有这一项：当作没写，免得误报「改了回复要求」。
        ({
          ...record,
          fields: { ...record.fields, replyGuide: record.fields.replyGuide ?? digest('') },
        } as OpenedSnapshot)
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

/** 试聊页抽屉能改、改了要重写才看得到的几项（开场白另算） */
const REPLY_FIELDS = FIELDS.filter((field) => field !== 'opening');

/**
 * 试聊这一段的身份：进页就「接着聊」（卡内容换成编辑页当前的），记下这次试的内容，
 * 下次进来能说出「改了哪些」；清空 = 从头再聊。
 * 试聊页上也能改设定：发消息、重写前先把改过的设定同步进这一段（sync），下一条回复就按新的来。
 */
export function useCreatorTestSession(characterId: string) {
  const local = useCreatorTestDraft(characterId);
  const { detail, character, draft, latestDraft } = local;
  const open = useOpenCreatorTestSessionMutation(characterId);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [changed, setChanged] = useState<CreatorTestField[]>([]);
  const [applied, setApplied] = useState<{ fields: Fingerprint; opening: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const openedFor = useRef<number | null>(null);
  const current = useRef({ sessionId, applied });
  current.current = { sessionId, applied };
  const missing = useMemo(() => (draft ? creatorTestMissingFields(draft) : []), [draft]);

  const remember = useCallback(
    (id: string, value: CharacterDraft, opening: string) => {
      const fields = fingerprint(value);
      writeOpened(characterId, { sessionId: id, fields, opening });
      current.current = { sessionId: id, applied: { fields, opening } };
      setApplied({ fields, opening });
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
          const same = previous?.sessionId === session.id;
          setChanged(same ? FIELDS.filter((field) => previous.fields[field] !== now[field]) : []);
          remember(
            session.id,
            draft,
            same ? (previous.opening ?? previous.fields.opening) : now.opening
          );
        },
      }
    );
    // open 每次渲染都是新引用；只在内容就绪或重试时打开（之后改设定走 sync）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, missing.length, attempt, characterId, remember]);

  /** 从头再聊：旧的一段作废，开一段新的（卡内容同样是编辑页当前的）。 */
  const restart = useCallback(async () => {
    const value = latestDraft();
    if (!value) return;
    const { session } = await open.mutateAsync({ draft: value, restart: true });
    setChanged([]);
    remember(session.id, value, fingerprint(value).opening);
  }, [latestDraft, open, remember]);

  /**
   * 把试聊页上改过的设定同步进这一段（不换段），返回改了哪几项；没改就不发请求。
   * 开场白也一起带上，但已经说过的开场白不会变，所以「开场白改了」的提示留着直到从头再聊。
   */
  const sync = useCallback(async (): Promise<CreatorTestField[]> => {
    const value = latestDraft();
    const { sessionId: id, applied: last } = current.current;
    if (!value || !id || !last) return [];
    const now = fingerprint(value);
    const fields = FIELDS.filter((field) => last.fields[field] !== now[field]);
    if (fields.length === 0) return [];
    const lacking = creatorTestMissingFields(value);
    if (lacking.length > 0) throw new Error(`先写好${lacking.join('和')}再试聊`);
    const { session } = await open.mutateAsync({ draft: value, restart: false });
    // 这一段在别处被清掉时后端会新开一段：新段的开场白就是现在的
    remember(session.id, value, session.id === id ? last.opening : now.opening);
    return fields.filter((field) => field !== 'opening');
  }, [latestDraft, open, remember]);

  const now = useMemo(() => (draft ? fingerprint(draft) : null), [draft]);
  const pending =
    now && applied ? REPLY_FIELDS.filter((field) => applied.fields[field] !== now[field]) : [];
  const openingChanged = Boolean(now && applied && now.opening !== applied.opening);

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
    updateDraft: local.update,
    flushDraft: local.flush,
    missing,
    sessionId,
    changed,
    dismissChanged: () => setChanged([]),
    /** 试聊页上改了、还没用到回复里的几项 */
    pending,
    openingChanged,
    sync,
    syncing: open.isPending && sessionId !== null,
    restart,
    restarting: open.isPending && sessionId !== null,
    /** 会话在别处被清掉了：重新打开一段 */
    reopen: retry,
    retry,
    error,
  };
}
