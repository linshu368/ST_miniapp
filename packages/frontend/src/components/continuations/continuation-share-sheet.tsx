'use client';

import { useMemo, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import {
  CONTINUATION_DESCRIPTION_MAX_LENGTH,
  CONTINUATION_TITLE_MAX_LENGTH,
  type ChatMessage,
  type GetModelCatalogData,
  type PublishContinuationData,
} from '@miniapp/shared';
import { NovelSheet } from '@/components/novels/novel-sheet';
import { ApiClientError } from '@/lib/api/client';
import {
  useContinuationPreviewQuery,
  usePublishContinuationMutation,
} from '@/lib/api/continuations';
import { createUuid } from '@/lib/uuid';
import { useContinuationSettingItems } from './continuation-settings';
import {
  ExposedTurnsPicker,
  IncludeList,
  ModelRow,
  SectionLabel,
  ShareBenefit,
  ShareCoverPicker,
  SharePreview,
  findModelName,
  lastTurns,
} from './continuation-share-parts';
import { useContinuationShareForm } from './use-continuation-share-form';

const ERROR_TEXT: Record<string, string> = {
  CONTINUATION_TURNS_NOT_ENOUGH: '轮数还不够，再聊几轮吧',
  CONTINUATION_OWN_TURNS_NOT_ENOUGH: '接手后聊的轮数还不够',
  CONTINUATION_LAST_TURN_INCOMPLETE: '最后一轮没回完整，回完或重新生成再分享',
  CONTINUATION_CARD_NOT_PUBLIC: '原卡没公开，暂时不能分享',
  CONTINUATION_TEST_SESSION: '试聊不能分享',
  CONTINUATION_COVER_REQUIRED: '先换一张自己的封面',
  CONTINUATION_UNAVAILABLE: '这段对话现在不能分享',
  CONTINUATION_REQUEST_CONFLICT: '刚才的发布还在处理，稍等再试',
};

function publishErrorText(error: unknown): string {
  if (error instanceof ApiClientError && error.code && ERROR_TEXT[error.code]) {
    return ERROR_TEXT[error.code]!;
  }
  return '发布没成功，再试一次吧';
}

export interface ContinuationShareSheetProps {
  open: boolean;
  onClose: () => void;
  characterId: string;
  sessionId: string;
  characterName: string;
  messages: readonly ChatMessage[];
  catalog: GetModelCatalogData | undefined;
  /** 从影像生成回来时带着的封面 */
  returnedCoverId: string | null;
  onPublished: (data: PublishContinuationData) => void;
}

/** 分享续章：换封面、选公开几轮、填标题简介、勾带上的设定，然后发布。 */
export function ContinuationShareSheet(props: ContinuationShareSheetProps) {
  const preview = useContinuationPreviewQuery(props.sessionId, props.open);
  return (
    <NovelSheet open={props.open} onClose={props.onClose} label="分享续章">
      <h2 className="pb-3 pt-1 text-center text-[15px] font-semibold">分享续章</h2>
      {preview.data ? (
        <ShareForm {...props} data={preview.data} />
      ) : preview.isError ? (
        <p role="alert" className="py-10 text-center text-[13px] text-muted-foreground">
          {publishErrorText(preview.error)}
        </p>
      ) : (
        <div className="flex justify-center py-12">
          <LoaderCircle className="size-6 animate-spin text-muted-foreground" aria-label="加载中" />
        </div>
      )}
    </NovelSheet>
  );
}

function ShareForm(
  props: ContinuationShareSheetProps & {
    data: NonNullable<ReturnType<typeof useContinuationPreviewQuery>['data']>;
  }
) {
  const { data } = props;
  const form = useContinuationShareForm({
    characterId: props.characterId,
    sessionId: props.sessionId,
    returnedCoverId: props.returnedCoverId,
  });
  const { draft, update } = form;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [requestId] = useState(createUuid);
  const publish = usePublishContinuationMutation(props.sessionId);
  const items = useContinuationSettingItems(data.settings);
  const modelName = findModelName(props.catalog, data.recommended_model_id);
  const turns = useMemo(
    () => lastTurns(props.messages, draft.exposed),
    [props.messages, draft.exposed]
  );
  const changed = Boolean(draft.coverAssetId);

  const submit = () => {
    if (!draft.coverAssetId || publish.isPending) return;
    publish.mutate(
      {
        request_id: requestId,
        title: draft.title.trim() || undefined,
        description: draft.description.trim() || undefined,
        cover_asset_id: draft.coverAssetId,
        exposed_turns: draft.exposed,
        recommended_model_id: draft.recommendModel && modelName ? data.recommended_model_id : null,
        include: draft.include,
      },
      {
        onSuccess: (result) => {
          form.clearDraft();
          props.onPublished(result);
        },
      }
    );
  };

  return (
    <div className="pb-2">
      <ShareBenefit />

      <SectionLabel>封面</SectionLabel>
      <ShareCoverPicker
        baseCoverUrl={data.base_cover_url}
        coverUrl={form.coverUrl}
        changed={changed}
        busy={form.coverBusy}
        error={form.coverError}
        onUpload={(file) => void form.uploadCover(file)}
        onGenerate={() => void form.generateCover()}
      />

      <SectionLabel>别人能看到最后几轮</SectionLabel>
      <ExposedTurnsPicker value={draft.exposed} onChange={(exposed) => update({ exposed })} />
      <div className="mt-2">
        <SharePreview turns={turns} names={data.sharer_names} characterName={props.characterName} />
      </div>

      <SectionLabel optional>标题</SectionLabel>
      <input
        value={draft.title}
        maxLength={CONTINUATION_TITLE_MAX_LENGTH}
        onChange={(event) => update({ title: event.target.value })}
        placeholder={data.default_title}
        className="h-11 w-full rounded-xl border border-border bg-background px-3 text-[14px] outline-none focus:border-primary"
      />
      <SectionLabel optional>简介</SectionLabel>
      <textarea
        value={draft.description}
        maxLength={CONTINUATION_DESCRIPTION_MAX_LENGTH}
        rows={2}
        onChange={(event) => update({ description: event.target.value })}
        placeholder="一句话说说现在的剧情"
        className="w-full resize-none rounded-xl border border-border bg-background px-3 py-2.5 text-[14px] leading-5 outline-none focus:border-primary"
      />

      <div className="mt-4">
        <ModelRow
          name={modelName}
          on={draft.recommendModel}
          onToggle={(recommendModel) => update({ recommendModel })}
        />
        <IncludeList
          items={items}
          include={draft.include}
          open={settingsOpen}
          onOpen={setSettingsOpen}
          onToggle={(key, on) => update({ include: { ...draft.include, [key]: on } })}
        />
      </div>

      {publish.isError ? (
        <p role="alert" className="mt-3 text-center text-[12px] text-destructive">
          {publishErrorText(publish.error)}
        </p>
      ) : null}
      <button
        type="button"
        disabled={!changed || publish.isPending}
        onClick={submit}
        className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-primary to-rose text-[15px] font-semibold text-primary-foreground shadow-lg shadow-primary/20 disabled:from-muted disabled:to-muted disabled:text-muted-foreground disabled:shadow-none"
      >
        {publish.isPending ? <LoaderCircle className="size-4 animate-spin" /> : null}
        {!changed ? '先换封面' : publish.isPending ? '发布中' : '发布续章'}
      </button>
    </div>
  );
}
