'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CONTINUATION_CARD_SETTING_KEYS,
  CONTINUATION_PLAY_SETTING_KEYS,
  DEFAULT_CONTINUATION_EXPOSED_TURNS,
  type ContinuationExposedTurns,
  type PublishContinuationRequest,
} from '@miniapp/shared';
import { useCreateCreatorCoverMutation, useCreatorCoverQuery } from '@/lib/api/creator-characters';
import {
  useCreateImagePlazaConversationMutation,
  validateImagePlazaReference,
} from '@/lib/api/image-plaza';
import { prepareCoverImage } from '@/lib/utils/cover-image';
import { createUuid } from '@/lib/uuid';

type Include = PublishContinuationRequest['include'];
const ALL_ON = Object.fromEntries(
  [...CONTINUATION_CARD_SETTING_KEYS, ...CONTINUATION_PLAY_SETTING_KEYS].map((key) => [key, true])
) as Include;

export interface ShareFormDraft {
  exposed: ContinuationExposedTurns;
  title: string;
  description: string;
  include: Include;
  /** false = 去掉推荐模型 */
  recommendModel: boolean;
  coverAssetId: string | null;
}

const EMPTY: ShareFormDraft = {
  exposed: DEFAULT_CONTINUATION_EXPOSED_TURNS,
  title: '',
  description: '',
  include: ALL_ON,
  recommendModel: true,
  coverAssetId: null,
};

// 去影像生成封面再回来，抽屉里填过的东西留在本次标签页里。
const draftKey = (sessionId: string) => `continuation-share-draft:${sessionId}`;
function readDraft(sessionId: string): ShareFormDraft {
  try {
    const raw = window.sessionStorage.getItem(draftKey(sessionId));
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<ShareFormDraft>) } : EMPTY;
  } catch {
    return EMPTY;
  }
}
function writeDraft(sessionId: string, draft: ShareFormDraft | null) {
  try {
    if (draft) window.sessionStorage.setItem(draftKey(sessionId), JSON.stringify(draft));
    else window.sessionStorage.removeItem(draftKey(sessionId));
  } catch {
    // 存不下只是回来后要重填，不影响分享本身。
  }
}

/**
 * 分享抽屉的表单：公开几轮、标题简介、带哪些设定、推荐模型、封面（上传或去影像生成）。
 * returnedCoverId：从影像生成回来时 URL 带的封面。
 */
export function useContinuationShareForm(input: {
  characterId: string;
  sessionId: string;
  returnedCoverId: string | null;
}) {
  const { characterId, sessionId, returnedCoverId } = input;
  const router = useRouter();
  const [draft, setDraft] = useState<ShareFormDraft>(() => {
    const saved = readDraft(sessionId);
    return returnedCoverId ? { ...saved, coverAssetId: returnedCoverId } : saved;
  });
  const [coverError, setCoverError] = useState('');
  const [uploadedUrl, setUploadedUrl] = useState<{ id: string; url: string } | null>(null);
  const upload = useCreateCreatorCoverMutation();
  const createStudio = useCreateImagePlazaConversationMutation();
  const busy = useRef(false);
  const returnedCover = useCreatorCoverQuery(
    draft.coverAssetId && uploadedUrl?.id !== draft.coverAssetId ? draft.coverAssetId : null
  );
  const coverUrl =
    uploadedUrl?.id === draft.coverAssetId
      ? uploadedUrl.url
      : (returnedCover.data?.asset.image_url ?? null);

  const update = useCallback((patch: Partial<ShareFormDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  }, []);
  useEffect(() => {
    if (returnedCoverId) update({ coverAssetId: returnedCoverId });
  }, [returnedCoverId, update]);

  const uploadCover = async (file: File) => {
    if (busy.current) return;
    busy.current = true;
    setCoverError('');
    try {
      validateImagePlazaReference(file);
      const payload = await prepareCoverImage(file);
      const { asset } = await upload.mutateAsync({
        id: createUuid(),
        source: 'upload',
        ...payload,
      });
      setUploadedUrl({ id: asset.id, url: asset.image_url });
      update({ coverAssetId: asset.id });
    } catch (error) {
      setCoverError(error instanceof Error ? error.message : '封面上传失败，请重试');
    } finally {
      busy.current = false;
    }
  };

  const generateCover = async () => {
    if (busy.current) return;
    busy.current = true;
    setCoverError('');
    try {
      writeDraft(sessionId, draft);
      const data = await createStudio.mutateAsync({});
      const back = `/chat/${characterId}?session=${sessionId}&share=continuation`;
      router.push(
        `/create/studio/${data.conversation.id}?creator_return=${encodeURIComponent(back)}`
      );
    } catch (error) {
      setCoverError(error instanceof Error ? error.message : '没能进入影像生成，再试一次吧');
    } finally {
      busy.current = false;
    }
  };

  return {
    draft,
    update,
    coverUrl,
    coverError,
    coverBusy: upload.isPending || createStudio.isPending,
    uploadCover,
    generateCover,
    clearDraft: () => writeDraft(sessionId, null),
  };
}
