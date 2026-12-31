'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FileUp, ImageIcon, LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { advancedImageAssetId, type AdvancedImportNote } from '@miniapp/shared';
import { advancedCardKeys } from '@/lib/api/advanced-cards';
import { creatorCharacterKeys } from '@/lib/api/creator-characters';
import { chatEntryPath } from '@/lib/chat-entry';
import { rememberCardKind } from '@/components/creation/card-kind';
import { CARD_FILE_ACCEPT } from '@/lib/advanced-card/read-card-file';
import { usePageReady } from '@/lib/perf/page-ready';
import { useTelegramBackButton } from '@/lib/telegram';
import { createUuid } from '@/lib/uuid';
import { importCardFile, type ImportResult, type ImportStage } from './import-card';
import { ADVANCED_IMPORT_PATH, advancedEditorPath } from './paths';

const STAGE_TEXT: Record<ImportStage, string> = {
  reading: '正在读取…',
  importing: '正在带入内容…',
  images: '正在保存图片…',
};
const NOTE_TEXT: Record<AdvancedImportNote['kind'], string> = {
  images: '封面和背景图',
  cg: 'CG',
  bgm: '背景音乐',
  shortcuts: '快捷指令',
  suggested_questions: '推荐问题',
  alternate_greetings: '备选开场白',
  depth_prompt: '深度提示',
  scripts: '脚本',
  world_book: '世界书',
  text_rules: '文本规则',
  unknown_fields: '其他内容',
};

export function AdvancedImport() {
  const router = useRouter();
  const client = useQueryClient();
  const picker = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  // 同一个文件重试沿用同一个编号，断网重试不会多出一张卡
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const [stage, setStage] = useState<ImportStage | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  usePageReady(ADVANCED_IMPORT_PATH, true, false, false);
  const back = useCallback(
    () => (result ? router.push('/creation?tab=created') : router.push('/creation')),
    [result, router]
  );
  useTelegramBackButton(back);
  useEffect(() => {
    rememberCardKind('created', 'world');
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function start(file: File) {
    if (stage) return;
    const key = `${file.name}:${file.size}:${file.lastModified}`;
    if (attempt.current?.key !== key) attempt.current = { key, id: createUuid() };
    setError('');
    try {
      const next = await importCardFile(attempt.current.id, file, (value) => {
        if (mounted.current) setStage(value);
      });
      attempt.current = null;
      client.setQueryData(advancedCardKeys.detail(next.card.id), { card: next.card });
      if (mounted.current) setResult(next);
    } catch (cause) {
      if (mounted.current)
        setError(cause instanceof Error ? cause.message : '没能导入，再试一次吧');
    } finally {
      void client.invalidateQueries({ queryKey: creatorCharacterKeys.list() });
      if (mounted.current) setStage(null);
    }
  }

  return (
    <main className="mx-auto flex min-h-[100svh] w-full max-w-lg flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 flex items-center border-b border-border/60 bg-background/90 px-2 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] backdrop-blur-xl">
        <button
          type="button"
          onClick={back}
          aria-label="返回"
          className="grid size-11 place-items-center rounded-xl text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <h1 className="flex-1 pr-11 text-center text-base font-semibold">
          {result ? '导入完成' : '导入'}
        </h1>
      </header>
      {result ? (
        <ImportDone result={result} />
      ) : (
        <div className="flex-1 px-4 py-5">
          <input
            ref={picker}
            type="file"
            accept={CARD_FILE_ACCEPT}
            className="sr-only"
            aria-label="选择角色卡文件"
            tabIndex={-1}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void start(file);
            }}
          />
          <button
            type="button"
            disabled={stage !== null}
            onClick={() => picker.current?.click()}
            className="flex min-h-[190px] w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-primary/35 bg-primary/5 px-4 text-center transition-colors active:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {stage ? (
              <LoaderCircle className="size-7 animate-spin text-primary" aria-hidden />
            ) : (
              <FileUp className="size-7 text-primary" strokeWidth={1.5} aria-hidden />
            )}
            <strong className="text-base font-semibold" role={stage ? 'status' : undefined}>
              {stage ? STAGE_TEXT[stage] : '选择文件'}
            </strong>
            {stage ? null : (
              <span className="text-xs text-muted-foreground">.json　.png　.charx，最大 50MB</span>
            )}
          </button>
          {error ? (
            <p role="alert" className="mt-3 text-sm leading-6 text-destructive">
              {error}
            </p>
          ) : null}
          <dl className="mt-5 space-y-3">
            <FormatRow title="作品文件 .json" detail="其他平台导出的作品，原样带入" />
            <FormatRow
              title="角色卡 .png .charx .json"
              detail="酒馆角色卡（V2 / V3），转成作品草稿"
            />
          </dl>
        </div>
      )}
    </main>
  );
}

function FormatRow({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card px-4 py-3">
      <dt className="text-sm font-medium">{title}</dt>
      <dd className="mt-1 text-xs text-muted-foreground">{detail}</dd>
    </div>
  );
}

function ImportDone({ result }: { result: ImportResult }) {
  const router = useRouter();
  const { card, notes, failedImages } = result;
  const coverId = advancedImageAssetId(card.content.display.cover);
  const cover = coverId ? card.image_urls[coverId] : undefined;
  return (
    <>
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-center">
        <div className="relative aspect-[3/4] w-[150px] overflow-hidden rounded-2xl border border-border/60 bg-muted">
          {cover ? (
            <img src={cover} alt="" className="size-full object-cover" />
          ) : (
            <ImageIcon
              className="absolute left-1/2 top-1/2 size-8 -translate-x-1/2 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.3}
              aria-hidden
            />
          )}
        </div>
        <h2 className="mt-5 text-xl font-semibold">{card.content.info.title || '未命名'}</h2>
        <span className="mt-2 rounded-md bg-secondary px-2 py-1 text-[11px] text-muted-foreground">
          私密草稿
        </span>
        {notes.length ? (
          <p className="mt-4 text-xs leading-6 text-muted-foreground">
            没有带入：{notes.map((note) => NOTE_TEXT[note.kind]).join('、')}
          </p>
        ) : null}
        {failedImages ? (
          <p className="mt-2 text-xs leading-6 text-destructive">
            有 {failedImages} 张图片没存下来，可以在编辑里换
          </p>
        ) : null}
      </div>
      <footer className="flex gap-3 border-t border-border/60 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3">
        <button
          type="button"
          onClick={() => router.push(chatEntryPath(card.id, { source: 'created' }))}
          className="min-h-12 flex-1 rounded-xl border border-border bg-card text-sm font-semibold active:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          预览作品
        </button>
        <button
          type="button"
          onClick={() => router.push(advancedEditorPath(card.id))}
          className="min-h-12 flex-1 rounded-xl bg-primary text-sm font-semibold text-primary-foreground active:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          编辑详情
        </button>
      </footer>
    </>
  );
}
