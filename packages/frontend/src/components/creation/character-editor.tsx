'use client';

import { useCreatorCharacterQuery, useCreatorCharactersQuery } from '@/lib/api/creator-characters';
import { useProductAuth } from '@/lib/auth/session';
import { usePageReady } from '@/lib/perf/page-ready';
import { createUuid } from '@/lib/uuid';
import { ArrowLeft } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { CharacterEditorHeader } from './character-editor-header';

import { CharacterEditorCover } from './character-editor-cover';
import { loadCharacterDraft, markFreshDraftId } from './character-editor-draft';
import { UUID } from './character-editor-fields';
import { CharacterEditorName, CharacterEditorOptions } from './character-editor-options';
import { CharacterEditorStatus, CharacterEditorSubmit } from './character-editor-status';
import { CharacterEditorStatusBar } from './character-editor-status-bar';
import { CharacterEditorReplyGuide } from './character-editor-reply-guide';
import { CharacterEditorTextFields } from './character-editor-text-fields';
import { useCharacterEditor } from './use-character-editor';
import { CreationModeSwitch } from '@/components/advanced-card/creation-mode-switch';
import { EditorOpeningShell } from '@/components/advanced-card/editor-opening-shell';
import { useEditorTestEntry } from '@/components/creator-test/use-editor-test-entry';
import { useSyncEditorAssistantContext } from '@/components/creator-assistant/use-creator-assistant-page-context';
import type { EditorProps } from './use-character-editor-state';

const CharacterEditorDialogHost = dynamic(
  () => import('./character-editor-dialog-host').then((m) => m.CharacterEditorDialogHost),
  { ssr: false }
);

export function CharacterEditorPage({ characterId }: { characterId?: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const sessionUserId = useProductAuth((state) => state.session?.userId);
  const requestedDraft = search.get('draft');
  const validRequestedDraft = requestedDraft && UUID.test(requestedDraft) ? requestedDraft : null;
  const [fallbackDraftId] = useState<string | null>(() => {
    if (characterId || validRequestedDraft) return null;
    const id = createUuid();
    markFreshDraftId(id);
    return id;
  });
  const draftId = characterId ?? validRequestedDraft ?? fallbackDraftId;
  // 新建页直接复用已登录会话 DB userId，避免为拿 ownerId 阻塞请求整张角色列表。
  const list = useCreatorCharactersQuery(!characterId && !sessionUserId);
  const detail = useCreatorCharacterQuery(characterId);
  const ownerId = characterId
    ? detail.data?.character.owner_user_id
    : (sessionUserId ?? list.data?.owner_user_id);
  const preloadedDraft = useMemo(() => {
    if (!characterId || !sessionUserId) return undefined;
    return loadCharacterDraft({
      ownerId: sessionUserId,
      draftId: characterId,
      characterId,
    }).catch(() => null);
  }, [characterId, sessionUserId]);
  const route = characterId ? '/creation/characters/:id/edit' : '/creation/characters/new';
  usePageReady(route, false, false, characterId ? detail.isError : !sessionUserId && list.isError);
  useEffect(() => {
    if (!characterId && !validRequestedDraft && draftId) {
      const params = new URLSearchParams(search.toString());
      params.set('draft', draftId);
      router.replace(`/creation/characters/new?${params.toString()}`, { scroll: false });
    }
  }, [characterId, validRequestedDraft, draftId, router, search]);
  const retry = () => {
    if (characterId) void detail.refetch();
    else void list.refetch();
  };
  if (characterId ? detail.isError : !sessionUserId && list.isError)
    return (
      <main className="mx-auto max-w-lg px-6 py-10">
        <Link
          href="/creation?tab=created"
          className="flex min-h-11 items-center gap-2 text-sm text-primary"
        >
          <ArrowLeft className="size-4" />
          返回我的创作
        </Link>
        <p className="mt-8 text-sm leading-7 text-foreground/80">
          {(characterId ? detail.error : list.error)?.message || '角色资料暂时没有加载成功。'}
        </p>
        <button
          type="button"
          onClick={retry}
          className="mt-4 min-h-11 rounded-xl border border-border px-5 text-sm"
        >
          重新加载
        </button>
      </main>
    );
  if (!characterId && (!draftId || !ownerId)) return <EditorOpeningShell mode="simple" />;
  if (!draftId || !ownerId || (characterId && !detail.data))
    return (
      <main className="mx-auto max-w-lg px-6 py-10 text-sm text-muted-foreground" aria-busy>
        正在准备角色资料…
      </main>
    );
  return (
    <CharacterEditor
      key={`${ownerId}:${draftId}`}
      ownerId={ownerId}
      draftId={draftId}
      character={detail.data?.character}
      preloadedDraft={ownerId === sessionUserId ? preloadedDraft : undefined}
      reloadCharacter={async () => {
        const result = await detail.refetch();
        if (result.error || !result.data)
          throw result.error ?? new Error('没读到最新的角色，再试一次吧。');
        return result.data.character;
      }}
    />
  );
}

function CharacterEditor(props: EditorProps) {
  const model = useCharacterEditor(props);
  useSyncEditorAssistantContext({
    isEdit: Boolean(props.character),
    pathname: props.character
      ? `/creation/characters/${props.character.id}/edit`
      : '/creation/characters/new',
    cardState: props.character ? props.character.state : 'unsaved_draft',
    visibility: model.visibility,
    reviewStatus: props.character?.review_status,
    coverAssetId: model.coverAssetId,
    draft: model.draft,
    hasUnsavedChanges: !model.unchanged,
  });
  const test = useEditorTestEntry(model);
  if (!model.local.ready && !props.character) return <EditorOpeningShell mode="simple" />;
  if (!model.local.ready)
    return (
      <main className="mx-auto max-w-lg px-6 py-10 text-sm text-muted-foreground" role="status">
        正在恢复草稿…
      </main>
    );
  const dialogOpen =
    model.recoveryOpen ||
    Boolean(model.editing) ||
    Boolean(model.fullCover && model.coverUrl) ||
    Boolean(model.session && model.polishOpen);
  return (
    <main
      className="mx-auto w-full max-w-lg px-6 pb-[max(24px,env(safe-area-inset-bottom))] pt-[max(20px,env(safe-area-inset-top))] pc:max-w-[62rem]"
      onBlur={() => {
        void model.local.flush();
      }}
    >
      <CharacterEditorHeader
        editing={Boolean(props.character)}
        busy={model.busy}
        status={model.local.status}
        onBack={() => void model.goBack()}
        test={{ onOpen: () => void test.openTest(), dimmed: test.dimmed, hint: test.hint }}
      />
      {props.character ? null : (
        <div className="mt-3 empty:hidden pc:mx-auto pc:max-w-[26rem]">
          <CreationModeSwitch mode="simple" simpleDraftId={props.draftId} />
        </div>
      )}
      <CharacterEditorStatus model={model} />
      {/* 电脑上形象固定在左边，右边往下写 */}
      <div className="pc:grid pc:grid-cols-[17rem_minmax(0,1fr)] pc:gap-x-14">
        <div className="pc:sticky pc:top-4 pc:self-start">
          <CharacterEditorCover model={model} />
        </div>
        <div className="min-w-0">
          <CharacterEditorName model={model} />
          <CharacterEditorTextFields model={model} />
          <CharacterEditorReplyGuide model={model} />
          <CharacterEditorStatusBar model={model} />
          <CharacterEditorOptions model={model} />
          <CharacterEditorSubmit model={model} />
        </div>
      </div>
      {dialogOpen ? <CharacterEditorDialogHost model={model} /> : null}
    </main>
  );
}
