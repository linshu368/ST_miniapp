'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { creatorTestMissingFields, type CharacterDraft } from '@miniapp/shared';
import { creatorTestPath } from './use-creator-test-chat';

/**
 * 编辑页上的「试聊」：新卡要先保存到我的空间（试聊挂在卡上），缺开场白或背景先补；
 * 进试聊前先把本机草稿落盘，试聊页读的就是它。
 */
export function useEditorTestEntry({
  characterId,
  draft,
  busy,
  flushLocal,
  focusMissing,
}: {
  characterId: string | undefined;
  draft: CharacterDraft;
  busy: boolean;
  flushLocal: () => Promise<boolean>;
  focusMissing: (label: string) => void;
}) {
  const router = useRouter();
  const [hint, setHint] = useState<string | null>(null);
  useEffect(() => {
    if (!hint) return;
    const timer = window.setTimeout(() => setHint(null), 3_000);
    return () => window.clearTimeout(timer);
  }, [hint]);
  const missing = creatorTestMissingFields(draft);
  const openTest = useCallback(async () => {
    if (busy) return;
    if (!characterId) return setHint('先保存到我的空间，再来试聊');
    if (missing.length > 0) {
      setHint(`先写好${missing.join('和')}再试聊`);
      focusMissing(missing[0]!);
      return;
    }
    if (!(await flushLocal())) return setHint('本地草稿还没保存成功，请稍后再试');
    router.replace(creatorTestPath(characterId), { scroll: false });
  }, [busy, characterId, flushLocal, focusMissing, missing, router]);
  return { hint, openTest, dimmed: !characterId || missing.length > 0 };
}
