'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { BookOpen, LoaderCircle, MoreHorizontal, Upload } from 'lucide-react';
import {
  CONTINUATION_DESCRIPTION_MAX_LENGTH,
  CONTINUATION_TITLE_MAX_LENGTH,
  type MyContinuationSummary,
} from '@miniapp/shared';
import { lobbyImageUrl } from '@/components/characters/character-cover-image';
import { NovelSheet } from '@/components/novels/novel-sheet';
import { useCreateCreatorCoverMutation } from '@/lib/api/creator-characters';
import {
  useMyContinuationsQuery,
  useSetContinuationPublicMutation,
  useUpdateContinuationMutation,
} from '@/lib/api/continuations';
import { validateImagePlazaReference } from '@/lib/api/image-plaza';
import { prepareCoverImage } from '@/lib/utils/cover-image';
import { createUuid } from '@/lib/uuid';
import { continuationPath, continuationShareLink, copyText } from './continuation-share-link';

const STATUS_TEXT = { public: '公开', withdrawn: '已撤回', taken_down: '已下架' } as const;

/** 「我的创作 · 续章」：自己分享出去的续章，看收益和接手人数，能改封面标题简介、撤回或重新公开。 */
export function MyContinuations() {
  const query = useMyContinuationsQuery();
  const [managing, setManaging] = useState<MyContinuationSummary | null>(null);
  const [editing, setEditing] = useState<MyContinuationSummary | null>(null);
  const list = query.data?.continuations ?? [];
  if (query.isPending) {
    return (
      <div role="status" className="flex min-h-32 items-center justify-center">
        <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <button
        type="button"
        onClick={() => void query.refetch()}
        className="mx-auto block min-h-11 py-10 text-sm text-muted-foreground"
      >
        续章没加载出来，点此重试
      </button>
    );
  }
  return (
    <>
      {list.length ? (
        <div className="grid grid-cols-2 items-start gap-3">
          {list.map((item) => (
            <MyContinuationCard key={item.id} item={item} onManage={() => setManaging(item)} />
          ))}
        </div>
      ) : (
        <div className="flex min-h-[220px] flex-col items-center justify-center text-center">
          <BookOpen className="mb-4 size-9 text-muted-foreground" strokeWidth={1.3} />
          <h3 className="text-sm font-medium text-foreground">还没有分享过续章</h3>
          <p className="mt-2 text-xs text-muted-foreground">聊满 40 轮，在对话顶栏点分享</p>
        </div>
      )}
      <ManageSheet
        item={managing}
        onClose={() => setManaging(null)}
        onEdit={(item) => {
          setManaging(null);
          setEditing(item);
        }}
      />
      {editing ? (
        <EditSheet key={editing.id} item={editing} onClose={() => setEditing(null)} />
      ) : null}
    </>
  );
}

function MyContinuationCard({
  item,
  onManage,
}: {
  item: MyContinuationSummary;
  onManage: () => void;
}) {
  return (
    <article className="relative overflow-hidden rounded-2xl border border-border/70 bg-card">
      <Link href={continuationPath(item.id)} className="block">
        <div className="relative aspect-[3/4] bg-muted">
          {item.avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={lobbyImageUrl(item.avatar_url)}
              alt=""
              loading="lazy"
              className="size-full object-cover"
            />
          ) : null}
          <span className="absolute right-2 top-2 rounded-md bg-primary/90 px-1.5 py-1 text-[10px] font-semibold leading-none text-primary-foreground">
            续章
          </span>
          <span className="absolute bottom-2 left-2 rounded-md bg-black/60 px-2 py-1 text-[10px] text-white/85 backdrop-blur-sm">
            {STATUS_TEXT[item.status]}
          </span>
        </div>
        <h3 className="truncate px-3 pt-3 text-sm font-medium text-foreground">{item.name}</h3>
      </Link>
      <div className="flex items-center justify-between gap-1 pl-3 pr-2">
        <p className="truncate text-[11px] text-muted-foreground">
          <span className="text-primary">✦ {item.earned_credits}</span> · {item.fork_count} 人接着玩
        </p>
        <button
          type="button"
          aria-label={`管理${item.name}`}
          onClick={onManage}
          className="inline-flex min-h-11 min-w-11 items-center justify-end px-1.5 text-muted-foreground"
        >
          <MoreHorizontal className="size-[18px]" aria-hidden />
        </button>
      </div>
    </article>
  );
}

function ManageSheet({
  item,
  onClose,
  onEdit,
}: {
  item: MyContinuationSummary | null;
  onClose: () => void;
  onEdit: (item: MyContinuationSummary) => void;
}) {
  const setPublic = useSetContinuationPublicMutation();
  const [notice, setNotice] = useState('');
  const row = 'flex min-h-12 w-full items-center justify-center text-[14px] disabled:opacity-50';
  return (
    <NovelSheet open={Boolean(item)} onClose={onClose} label="管理续章">
      {item ? (
        <div className="divide-y divide-border/60 pb-1">
          <p className="truncate pb-3 pt-1 text-center text-[13px] text-muted-foreground">
            {item.name}
          </p>
          <button
            type="button"
            className={row}
            onClick={async () => {
              const ok = await copyText(continuationShareLink(item.id, item.telegram_link));
              setNotice(ok ? '链接已复制' : '复制失败');
            }}
          >
            {notice || '复制链接'}
          </button>
          {item.status !== 'taken_down' ? (
            <button type="button" className={row} onClick={() => onEdit(item)}>
              编辑封面、标题和简介
            </button>
          ) : null}
          {item.status !== 'taken_down' ? (
            <button
              type="button"
              disabled={setPublic.isPending}
              className={row}
              onClick={() =>
                setPublic.mutate(
                  { id: item.id, open: item.status === 'withdrawn' },
                  { onSuccess: onClose }
                )
              }
            >
              {item.status === 'withdrawn' ? '重新公开' : '撤回（已接手的不受影响）'}
            </button>
          ) : (
            <p className="py-3 text-center text-[12px] text-muted-foreground">已被下架</p>
          )}
          {setPublic.isError ? (
            <p role="alert" className="py-2 text-center text-[12px] text-destructive">
              没改成，再试一次
            </p>
          ) : null}
        </div>
      ) : null}
    </NovelSheet>
  );
}

function EditSheet({ item, onClose }: { item: MyContinuationSummary; onClose: () => void }) {
  const [title, setTitle] = useState(item.name);
  const [description, setDescription] = useState(item.description);
  const [cover, setCover] = useState<{ id: string; url: string } | null>(null);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const upload = useCreateCreatorCoverMutation();
  const update = useUpdateContinuationMutation(item.id);
  const pickCover = async (file: File) => {
    setError('');
    try {
      validateImagePlazaReference(file);
      const payload = await prepareCoverImage(file);
      const { asset } = await upload.mutateAsync({
        id: createUuid(),
        source: 'upload',
        ...payload,
      });
      setCover({ id: asset.id, url: asset.image_url });
    } catch (err) {
      setError(err instanceof Error ? err.message : '封面上传失败，请重试');
    }
  };
  // 只提交改过的项：默认标题「底卡名 · 第 N 轮」可能超过 20 字，一起提交会让改简介、换封面也存不上。
  const save = () => {
    const nextTitle = title.trim();
    const nextDescription = description.trim();
    const changes = {
      ...(nextTitle !== item.name ? { title: nextTitle } : {}),
      ...(nextDescription !== item.description ? { description: nextDescription } : {}),
      ...(cover ? { cover_asset_id: cover.id } : {}),
    };
    if (Object.keys(changes).length === 0) onClose();
    else update.mutate(changes, { onSuccess: onClose });
  };
  const input =
    'w-full rounded-xl border border-border bg-background px-3 text-[14px] outline-none focus:border-primary';
  return (
    <NovelSheet open onClose={onClose} label="编辑续章">
      <h2 className="pb-3 pt-1 text-center text-[15px] font-semibold">编辑续章</h2>
      <div className="flex items-center gap-3">
        <div className="aspect-[3/4] w-[72px] shrink-0 overflow-hidden rounded-xl bg-secondary">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={cover?.url ?? lobbyImageUrl(item.avatar_url)}
            alt=""
            className="size-full object-cover"
          />
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void pickCover(file);
          }}
        />
        <button
          type="button"
          disabled={upload.isPending}
          onClick={() => fileInput.current?.click()}
          className="flex min-h-9 items-center gap-1 rounded-full border border-border px-3 text-[12px] disabled:opacity-50"
        >
          {upload.isPending ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : (
            <Upload className="size-3.5" />
          )}
          换封面
        </button>
      </div>
      <input
        value={title}
        maxLength={CONTINUATION_TITLE_MAX_LENGTH}
        onChange={(event) => setTitle(event.target.value)}
        aria-label="标题"
        className={`${input} mt-4 h-11`}
      />
      <textarea
        value={description}
        maxLength={CONTINUATION_DESCRIPTION_MAX_LENGTH}
        rows={2}
        onChange={(event) => setDescription(event.target.value)}
        aria-label="简介"
        placeholder="一句话说说现在的剧情"
        className={`${input} mt-2 resize-none py-2.5 leading-5`}
      />
      {error || update.isError ? (
        <p role="alert" className="mt-2 text-center text-[12px] text-destructive">
          {error || '没保存上，再试一次'}
        </p>
      ) : null}
      <button
        type="button"
        disabled={!title.trim() || update.isPending || upload.isPending}
        onClick={save}
        className="mt-4 min-h-12 w-full rounded-2xl bg-gradient-to-r from-primary to-rose text-[15px] font-semibold text-primary-foreground disabled:opacity-55"
      >
        {update.isPending ? '保存中' : '保存'}
      </button>
    </NovelSheet>
  );
}
