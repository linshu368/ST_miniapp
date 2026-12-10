'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CharacterDraftSchema, creatorTestMissingFields } from '@miniapp/shared';
import {
  initialCharacterEditorDraft,
  saveCharacterDraft,
} from '@/components/creation/character-editor-draft';
import type { EditorModel } from '@/components/creation/use-character-editor';
import { creatorTestPath } from './creator-test-paths';

/**
 * 编辑页上的「试聊」：缺开场白或背景先补；进试聊前先把本机草稿落盘，试聊页读的就是它。
 * 新卡在后台还不存在，而试聊挂在卡上：先在后台存一份不发布的草稿（不审核、不进大厅），
 * 再把本机草稿挪到这张卡名下，作者留在「编辑｜试聊」之间来回改，不用先走保存发布。
 */
export function useEditorTestEntry(model: EditorModel) {
  const { character, ownerId, draftId, local, save, busy, busyRef, setWorking, mounted } = model;
  const { focusMissing } = model;
  const router = useRouter();
  const [hint, setHint] = useState<string | null>(null);
  useEffect(() => {
    if (!hint) return;
    const timer = window.setTimeout(() => setHint(null), 3_000);
    return () => window.clearTimeout(timer);
  }, [hint]);
  const missing = creatorTestMissingFields(local.value.draft);

  const createServerDraft = useCallback(async () => {
    const value = local.value;
    const parsed = CharacterDraftSchema.safeParse(value.draft);
    if (!parsed.success)
      throw new Error(parsed.error.issues[0]?.message ?? '内容超出可保存范围，请检查长度');
    // 同一个 draftId 重复创建会返回原记录（幂等），所以点两次或重试不会多出一张卡
    const { character: created } = await save.mutateAsync({
      body: { id: draftId, draft: parsed.data, cover_asset_id: value.coverAssetId },
    });
    await saveCharacterDraft(
      { ownerId, draftId: created.id, characterId: created.id },
      {
        ...value,
        serverRevision: created.revision,
        baselineFingerprint: initialCharacterEditorDraft(created).baselineFingerprint,
      }
    );
    await local.clear();
    return created.id;
  }, [draftId, local, ownerId, save]);

  const openTest = useCallback(async () => {
    if (busy || busyRef.current) return;
    if (missing.length > 0) {
      setHint(`先写好${missing.join('和')}再试聊`);
      focusMissing(missing[0]!);
      return;
    }
    if (character) {
      if (!(await local.flush())) return setHint('本地草稿还没保存成功，请稍后再试');
      router.replace(creatorTestPath(character.id), { scroll: false });
      return;
    }
    busyRef.current = true;
    setWorking(true);
    try {
      router.replace(creatorTestPath(await createServerDraft()), { scroll: false });
    } catch (error) {
      if (mounted.current)
        setHint(error instanceof Error && error.message ? error.message : '没准备好，再试一次');
    } finally {
      busyRef.current = false;
      if (mounted.current) setWorking(false);
    }
  }, [
    busy,
    busyRef,
    character,
    createServerDraft,
    focusMissing,
    local,
    missing,
    mounted,
    router,
    setWorking,
  ]);
  return { hint, openTest, dimmed: missing.length > 0 };
}
