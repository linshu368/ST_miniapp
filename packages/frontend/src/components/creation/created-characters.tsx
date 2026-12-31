'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  ChartNoAxesColumnIncreasing,
  ChevronRight,
  LoaderCircle,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Plus,
} from 'lucide-react';
import type { CreatorCharacterSummary } from '@miniapp/shared';
import {
  prefetchCreatorCharacterDetail,
  useCreatorCharactersQuery,
} from '@/lib/api/creator-characters';
import { prefetchCreatorAnalyticsOverview } from '@/lib/api/creator-analytics';
import { chatEntryPath } from '@/lib/chat-entry';
import { advancedEditorPath } from '@/components/advanced-card/paths';
import { WorldCardBadge } from '@/components/characters/world-card-badge';
import { creatorTestPath } from '@/components/creator-test/creator-test-paths';
import {
  getCharacterDraftChangeState,
  listCharacterDrafts,
  type StoredCharacterDraft,
} from './character-editor-draft';
import { ofCardKind, type CardKind } from './card-kind';
import { cn } from '@/lib/utils';
import { trackInstantInteraction } from '@/lib/perf/action-tracker';
import { useFeature } from '@/lib/policy/use-feature';
import { MyContinuations } from '@/components/continuations/my-continuations';
import {
  createdCharacterStatusLabel,
  DeleteCreatedCharacterSheet,
  ManageCreatedCharacterSheet,
  VisibilityCreatedCharacterSheet,
} from './created-character-sheets';

const FILTERS = ['全部', '草稿', '私密', '公开', '续章'] as const;
type CreatedFilter = (typeof FILTERS)[number];
export function findCreatedCharacterDraft(
  characterId: string,
  drafts: readonly StoredCharacterDraft[]
): StoredCharacterDraft | undefined {
  return drafts.reduce<StoredCharacterDraft | undefined>((latest, draft) => {
    if (
      draft.recoveryFor ||
      (draft.characterId ?? draft.draftId) !== characterId ||
      getCharacterDraftChangeState(draft) === 'unchanged'
    )
      return latest;
    return !latest || draft.updatedAt > latest.updatedAt ? draft : latest;
  }, undefined);
}

function draftEditPath(draft: StoredCharacterDraft): string {
  return draft.characterId
    ? `/creation/characters/${draft.characterId}/edit`
    : `/creation/characters/new?draft=${encodeURIComponent(draft.draftId)}`;
}

function hasDraftContent({ draft, coverAssetId }: StoredCharacterDraft): boolean {
  return Boolean(
    coverAssetId ||
    [draft.name, draft.description, draft.background, draft.opening, draft.preset].some((text) =>
      text.trim()
    ) ||
    draft.tags.length ||
    draft.selectedPresetIds?.length ||
    draft.backgroundFiles.length ||
    draft.presetFiles.length ||
    draft.statusBar ||
    draft.replyGuide?.trim()
  );
}

/** kind 为空时不分种类 */
export function CreatedCharacters({ kind }: { kind: CardKind | null }) {
  const query = useCreatorCharactersQuery();
  const [filter, setFilter] = useState<CreatedFilter>('全部');
  const [drafts, setDrafts] = useState<StoredCharacterDraft[]>([]);
  const [draftError, setDraftError] = useState(false);
  const [changing, setChanging] = useState<CreatorCharacterSummary | null>(null);
  const [managing, setManaging] = useState<CreatorCharacterSummary | null>(null);
  const [deleting, setDeleting] = useState<CreatorCharacterSummary | null>(null);
  const owner = query.data?.owner_user_id;
  useEffect(() => {
    let cancelled = false;
    setDrafts([]);
    if (owner)
      void listCharacterDrafts(owner).then(
        (rows) => {
          if (!cancelled) {
            setDrafts(rows);
            setDraftError(false);
          }
        },
        () => {
          if (!cancelled) setDraftError(true);
        }
      );
    return () => {
      cancelled = true;
    };
  }, [owner]);
  const world = kind === 'world';
  const cards = (query.data?.characters ?? []).filter(kind ? ofCardKind(kind) : () => true);
  const localByCharacter = new Map(
    cards.map((card) => [card.id, findCreatedCharacterDraft(card.id, drafts)])
  );
  const shown = cards.filter(
    (card) =>
      filter === '全部' ||
      (filter === '草稿'
        ? card.state === 'draft' || Boolean(localByCharacter.get(card.id))
        : card.state !== 'draft' && card.visibility === (filter === '私密' ? 'private' : 'public'))
  );
  const unsaved =
    !world && (filter === '全部' || filter === '草稿')
      ? drafts.filter(
          (draft) =>
            !draft.characterId &&
            !cards.some((card) => card.id === draft.draftId) &&
            hasDraftContent(draft)
        )
      : [];
  return (
    <div aria-label={world ? '自己创作的大世界卡' : '自己创作的角色'}>
      <CreatedFilterBar filter={filter} onChange={setFilter} world={world} />
      {filter === '续章' ? (
        <MyContinuations />
      ) : query.isPending ? (
        <div
          role="status"
          className="flex min-h-32 items-center justify-center gap-2 text-sm text-muted-foreground"
        >
          <LoaderCircle className="size-4 animate-spin" />
          正在读取你的创作
        </div>
      ) : query.isError ? (
        <div role="alert" className="py-10 text-center text-sm text-muted-foreground">
          暂时没能读取你的创作
          <button
            onClick={() => void query.refetch()}
            className="mx-auto mt-3 block min-h-11 px-4 text-primary"
          >
            重新加载
          </button>
        </div>
      ) : (
        <>
          {draftError ? (
            <p role="status" className="mb-3 text-xs text-muted-foreground">
              本地草稿暂时无法读取，已保存的角色仍可使用。
            </p>
          ) : null}
          {shown.length || unsaved.length ? (
            <div className="grid grid-cols-2 items-start gap-3">
              {unsaved.map((draft) => (
                <Link
                  key={draft.key}
                  href={`/creation/characters/new?draft=${encodeURIComponent(draft.draftId)}`}
                  className="overflow-hidden rounded-2xl border border-border/70 bg-card"
                >
                  <div className="relative aspect-[3/4] bg-muted">
                    {draft.coverUrl ? (
                      <img src={draft.coverUrl} alt="" className="size-full object-cover" />
                    ) : (
                      <BookOpen className="absolute left-1/2 top-1/2 size-8 -translate-x-1/2 -translate-y-1/2 text-muted-foreground" />
                    )}
                    <span className="absolute bottom-2 left-2 rounded-md bg-black/55 px-2 py-1 text-[10px] text-white/80">
                      {draft.recoveryFor ? '修改备份' : '本地草稿'}
                    </span>
                  </div>
                  <p className="truncate px-3 pt-3 text-sm text-foreground">
                    {draft.draft.name || '未命名角色'}
                  </p>
                  <span className="flex min-h-11 items-center px-3 text-xs text-muted-foreground">
                    继续编辑
                  </span>
                </Link>
              ))}
              {shown.map((card) => (
                <CreatedCharacterCard
                  key={card.id}
                  card={card}
                  localDraft={localByCharacter.get(card.id)}
                  draftFilter={filter === '草稿'}
                  onManage={() => setManaging(card)}
                />
              ))}
            </div>
          ) : (
            <NothingCreated filter={filter} world={world} />
          )}
        </>
      )}
      <VisibilityCreatedCharacterSheet card={changing} onClose={() => setChanging(null)} />
      <ManageCreatedCharacterSheet
        card={managing}
        onClose={() => setManaging(null)}
        onVisibility={(card) => {
          setManaging(null);
          setChanging(card);
        }}
        onDelete={(card) => {
          setManaging(null);
          setDeleting(card);
        }}
      />
      <DeleteCreatedCharacterSheet card={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}

function NothingCreated({ filter, world }: { filter: CreatedFilter; world: boolean }) {
  const noun = world ? '大世界卡' : '角色';
  return (
    <div className="flex min-h-[220px] flex-col items-center justify-center text-center">
      <BookOpen className="mb-4 size-9 text-muted-foreground" strokeWidth={1.3} />
      <h3 className="text-sm font-medium text-foreground">
        {filter === '全部' ? `还没有创作的${noun}` : `这里还没有${filter}${noun}`}
      </h3>
      {/* 大世界卡的导入和新建就在上面那张卡里，不重复放 */}
      {world ? null : (
        <>
          <Link
            href="/creation/characters/new"
            className="mt-5 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-secondary/50 px-5 text-xs text-primary"
          >
            <Plus className="size-4" />
            创作角色卡
          </Link>
          <Link
            href="/wishes?from=creation"
            className="mt-2 inline-flex min-h-11 items-center text-xs text-muted-foreground active:text-primary"
          >
            还没想好题材？去心愿墙看看
          </Link>
        </>
      )}
    </div>
  );
}

function CreatedCharacterCard({
  card,
  localDraft,
  draftFilter,
  onManage,
}: {
  card: CreatorCharacterSummary;
  localDraft: StoredCharacterDraft | undefined;
  draftFilter: boolean;
  onManage: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const advanced = card.card_format === 'advanced';
  const editingPath = advanced
    ? advancedEditorPath(card.id)
    : localDraft
      ? draftEditPath(localDraft)
      : `/creation/characters/${card.id}/edit`;
  const openEditor = card.state === 'draft' || (draftFilter && Boolean(localDraft));
  const warmEditor = useCallback(() => {
    void Promise.resolve(router.prefetch(editingPath)).catch(() => {});
    if (!advanced) void prefetchCreatorCharacterDetail(queryClient, card.id);
  }, [advanced, card.id, editingPath, queryClient, router]);
  return (
    <article className="relative overflow-hidden rounded-2xl border border-border/70 bg-card">
      <Link
        href={openEditor ? editingPath : chatEntryPath(card.id, { source: 'created' })}
        onPointerEnter={openEditor ? warmEditor : undefined}
        onTouchStart={openEditor ? warmEditor : undefined}
        onFocus={openEditor ? warmEditor : undefined}
        aria-label={openEditor ? `继续编辑${card.name || '角色'}` : `与${card.name}聊天`}
        className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <div className="relative aspect-[3/4] bg-muted">
          {card.cover_url ? (
            <img src={card.cover_url} alt="" loading="lazy" className="size-full object-cover" />
          ) : (
            <BookOpen className="absolute left-1/2 top-1/2 size-8 -translate-x-1/2 -translate-y-1/2 text-muted-foreground" />
          )}
          <span className="absolute bottom-2 left-2 rounded-md bg-black/60 px-2 py-1 text-[10px] text-white/85 backdrop-blur-sm">
            {createdCharacterStatusLabel(card)}
          </span>
          <WorldCardBadge character={card} />
        </div>
        <h3 className="truncate px-3 pt-3 text-sm font-medium text-foreground">
          {card.name || '未命名角色'}
        </h3>
      </Link>
      {/* 点封面是正式聊天；试聊（不计数据、只开畅聊）从右上角进，用编辑页还没提交的内容；高级卡没有这种试聊 */}
      {advanced ? null : (
        <Link
          href={creatorTestPath(card.id)}
          aria-label={`试聊${card.name || '角色'}`}
          className="absolute right-0 top-0 flex min-h-11 min-w-11 items-start justify-end p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span className="inline-flex items-center gap-1 rounded-md bg-black/60 px-2 py-1 text-[10px] text-white/90 backdrop-blur-sm">
            <MessageCircle className="size-3" aria-hidden />
            试聊
          </span>
        </Link>
      )}
      {localDraft ? (
        <p className="mt-1 px-3 text-xs leading-5 text-primary">
          {getCharacterDraftChangeState(localDraft) === 'changed'
            ? '有未提交修改'
            : '本地内容待确认'}
        </p>
      ) : null}
      {card.review_status === 'rejected' && card.review_message ? (
        <p className="mt-1 line-clamp-2 px-3 text-xs leading-5 text-destructive">
          {card.review_message}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-1 px-2">
        <Link
          href={editingPath}
          onPointerEnter={warmEditor}
          onTouchStart={warmEditor}
          onFocus={warmEditor}
          className="inline-flex min-h-11 items-center gap-1 whitespace-nowrap text-xs text-muted-foreground"
        >
          <Pencil className="size-3.5" />
          {localDraft || card.state === 'draft' ? '继续编辑' : '编辑'}
        </Link>
        <button
          type="button"
          aria-label={`管理${card.name || '角色'}`}
          onClick={onManage}
          className="inline-flex min-h-11 min-w-11 items-center justify-end px-1.5 text-muted-foreground"
        >
          <MoreHorizontal className="size-[18px]" aria-hidden />
        </button>
      </div>
    </article>
  );
}

function AnalyticsLink() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const warm = useCallback(() => {
    void Promise.resolve(router.prefetch('/creation/data')).catch(() => {});
    void prefetchCreatorAnalyticsOverview(queryClient);
  }, [queryClient, router]);
  return (
    <Link
      href="/creation/data"
      prefetch={false}
      aria-label="创作数据"
      onPointerEnter={warm}
      onTouchStart={warm}
      onFocus={warm}
      className="ml-auto inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap text-[13px] font-medium text-primary"
    >
      <ChartNoAxesColumnIncreasing className="size-4" strokeWidth={1.6} aria-hidden />
      <span>
        <span className="max-[359px]:hidden">创作</span>数据
      </span>
      <ChevronRight className="size-3.5" aria-hidden />
    </Link>
  );
}

/** 作品状态筛选；「续章」只在续章功能开着时出现，大世界卡没有续章。 */
function CreatedFilterBar({
  filter,
  onChange,
  world,
}: {
  filter: CreatedFilter;
  onChange: (filter: CreatedFilter) => void;
  world: boolean;
}) {
  const continuations = useFeature('chat.continuation_share').enabled;
  return (
    <div aria-label="作品状态" className="-mt-1.5 mb-2 flex items-center">
      {FILTERS.filter((item) => item !== '续章' || (continuations && !world)).map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={filter === item}
          onClick={() => {
            trackInstantInteraction('creation_filter_change', '/creation');
            onChange(item);
          }}
          className={cn(
            'min-h-11 shrink-0 px-2 text-[13px] first:-ml-2 min-[360px]:px-[9px] pc:px-3',
            filter === item ? 'font-semibold text-primary' : 'text-muted-foreground'
          )}
        >
          {item}
        </button>
      ))}
      <AnalyticsLink />
    </div>
  );
}
