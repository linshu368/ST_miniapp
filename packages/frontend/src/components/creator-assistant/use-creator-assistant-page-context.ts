'use client';

import { useEffect, useId } from 'react';
import {
  checkStatusBarTemplate,
  CREATOR_TEST_MAX_ROUNDS,
  creatorPublishMissingFields,
  type CharacterDraft,
  type CreatorAssistantPageContext,
  type CreatorReviewStatus,
  type CreatorVisibility,
} from '@miniapp/shared';
import { useCreatorAssistantContextStore } from '@/stores/creator-assistant-context-store';

/** 编辑页实时同步草稿、缺失必填项与状态栏逐条报错给写卡助手（只读）。 */
export function useSyncEditorAssistantContext(input: {
  isEdit: boolean;
  pathname: string;
  cardState: 'unsaved_draft' | 'draft' | 'ready';
  visibility: CreatorVisibility;
  reviewStatus?: CreatorReviewStatus;
  coverAssetId: string | null;
  draft: CharacterDraft;
  hasUnsavedChanges: boolean;
}) {
  const sourceId = useId();
  const setContext = useCreatorAssistantContextStore((s) => s.setContext);
  const clearContext = useCreatorAssistantContextStore((s) => s.clearContext);

  useEffect(() => {
    const missingFields = creatorPublishMissingFields(input.draft, input.coverAssetId);
    const statusBarIssues = input.draft.statusBar
      ? checkStatusBarTemplate(input.draft.statusBar).map((issue) => issue.message)
      : [];
    const ctx: CreatorAssistantPageContext = {
      page: input.isEdit ? 'editor_edit' : 'editor_new',
      pathname: input.pathname,
      cardState: input.cardState,
      visibility: input.visibility,
      ...(input.reviewStatus ? { reviewStatus: input.reviewStatus } : {}),
      hasCover: Boolean(input.coverAssetId),
      missingFields,
      statusBarIssues,
      draft: input.draft,
      hasUnsavedChanges: input.hasUnsavedChanges,
    };
    setContext(sourceId, ctx);
  }, [
    sourceId,
    setContext,
    input.isEdit,
    input.pathname,
    input.cardState,
    input.visibility,
    input.reviewStatus,
    input.coverAssetId,
    input.draft,
    input.hasUnsavedChanges,
  ]);

  useEffect(() => () => clearContext(sourceId), [clearContext, sourceId]);
}

/** 试聊页实时同步当前轮数与试聊快照给写卡助手（只读）。 */
export function useSyncTestChatAssistantContext(input: {
  pathname: string;
  roundsUsed: number;
  hasUnsavedChanges: boolean;
  draft?: CharacterDraft;
}) {
  const sourceId = useId();
  const setContext = useCreatorAssistantContextStore((s) => s.setContext);
  const clearContext = useCreatorAssistantContextStore((s) => s.clearContext);

  useEffect(() => {
    setContext(sourceId, {
      page: 'test_chat',
      pathname: input.pathname,
      roundsUsed: input.roundsUsed,
      maxRounds: CREATOR_TEST_MAX_ROUNDS,
      hasUnsavedChanges: input.hasUnsavedChanges,
      ...(input.draft ? { draft: input.draft } : {}),
    });
  }, [
    sourceId,
    setContext,
    input.pathname,
    input.roundsUsed,
    input.hasUnsavedChanges,
    input.draft,
  ]);

  useEffect(() => () => clearContext(sourceId), [clearContext, sourceId]);
}
