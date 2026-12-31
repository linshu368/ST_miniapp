'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, ImagePlus, LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';

import {
  prefetchImagePlazaConfig,
  useCreateImagePlazaConversationMutation,
} from '@/lib/api/image-plaza';
import { rememberStudioReturn } from '@/lib/image-plaza-return';
import { discardPendingAction, startPendingAction } from '@/lib/perf/action-tracker';

/**
 * 创作页「图片与视频」：直接新建一次创作进生成页（作品广场在小说栏的「影像」里）。
 * 与影像页「去创作」同一路径；从这里进的生成页，返回回到创作页。
 */
export function ImageStudioEntry() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = useCreateImagePlazaConversationMutation();
  const warm = () => {
    void Promise.resolve(router.prefetch('/create/studio/new')).catch(() => {});
    void prefetchImagePlazaConfig(queryClient);
  };
  const open = () => {
    if (create.isPending) return;
    warm();
    startPendingAction('create_conversation');
    create.mutate(
      {},
      {
        onSuccess: ({ conversation }) => {
          rememberStudioReturn('/creation');
          router.push(`/create/studio/${conversation.id}`);
        },
        onError: () => discardPendingAction('create_conversation'),
      }
    );
  };
  return (
    <button
      type="button"
      onClick={open}
      onPointerEnter={warm}
      onTouchStart={warm}
      onFocus={warm}
      aria-busy={create.isPending}
      className="flex min-h-[66px] w-full items-center gap-3 rounded-2xl border border-border/60 bg-card px-4 py-3 text-left transition-colors active:bg-border/70 dark:active:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary">
        {create.isPending ? (
          <LoaderCircle className="size-5 animate-spin text-muted-foreground" aria-hidden />
        ) : (
          <ImagePlus className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <strong className="block text-[13px] font-medium text-foreground">图片与视频</strong>
        {create.isError ? (
          <span role="alert" className="mt-0.5 block text-xs text-destructive">
            没能打开，再点一次
          </span>
        ) : (
          <span className="mt-0.5 block text-xs text-muted-foreground">AI 生成</span>
        )}
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}
