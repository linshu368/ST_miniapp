'use client';

import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, Sparkles, Upload, X } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ADVANCED_IMAGE_ASSET_PREFIX,
  advancedImageAssetId,
  advancedImageSlot,
  type AdvancedImageSlot,
} from '@miniapp/shared';
import { advancedEditorPath } from '@/components/advanced-card/paths';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { transferAdvancedImage } from '@/lib/api/advanced-cards';
import { useCreateCreatorCoverMutation, useCreatorCoverQuery } from '@/lib/api/creator-characters';
import {
  useCreateImagePlazaConversationMutation,
  validateImagePlazaReference,
} from '@/lib/api/image-plaza';
import { cn } from '@/lib/utils';
import { prepareCoverImage } from '@/lib/utils/cover-image';
import { createUuid } from '@/lib/uuid';
import { EditorSheet } from './editor-sheet';
import { Label, Panel, TextField } from './fields';
import { readLocal, writeLocal } from './local-settings';
import type { AdvancedEditorModel } from './use-advanced-editor';

const SLOT_TEXT: Record<AdvancedImageSlot, { name: string; ratio: string }> = {
  cover: { name: '封面图', ratio: '2:3' },
  background_desktop: { name: '聊天背景', ratio: '16:9' },
  background_mobile: { name: '移动端背景图', ratio: '9:16' },
};
/** 背景要铺满整屏，按封面的尺寸压会糊 */
const BACKGROUND_MAX_EDGE = 2_048;

/** 三个图位的动作：上传、去生图页、用链接、移除。一次只做一件。 */
function useImageActions(editor: AdvancedEditorModel) {
  const router = useRouter();
  const upload = useCreateCreatorCoverMutation();
  const createStudio = useCreateImagePlazaConversationMutation();
  const [busy, setBusy] = useState<{ slot: AdvancedImageSlot; kind: string } | null>(null);
  const [failed, setFailed] = useState<{ slot: AdvancedImageSlot; message: string } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = async (slot: AdvancedImageSlot, kind: string, task: () => Promise<void>) => {
    if (busy) return false;
    setBusy({ slot, kind });
    setFailed(null);
    try {
      await task();
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '这张图没用上，再试一次吧';
      if (mounted.current) setFailed({ slot, message });
      return false;
    } finally {
      if (mounted.current) setBusy(null);
    }
  };
  const use = (slot: AdvancedImageSlot, assetId: string, url: string) => {
    editor.addImageUrl(assetId, url);
    editor.patchDisplay({ [slot]: ADVANCED_IMAGE_ASSET_PREFIX + assetId });
  };
  const ensureSaved = async () => {
    if (!(await editor.flush())) throw new Error('草稿还没存上，稍后再试');
  };

  return {
    busy,
    failed,
    use,
    remove: (slot: AdvancedImageSlot) => editor.patchDisplay({ [slot]: '' }),
    upload: (slot: AdvancedImageSlot, file: File) =>
      run(slot, 'upload', async () => {
        validateImagePlazaReference(file);
        const image = await prepareCoverImage(
          file,
          slot === 'cover' ? undefined : BACKGROUND_MAX_EDGE
        );
        const { asset } = await upload.mutateAsync({
          id: createUuid(),
          source: 'upload',
          ...image,
        });
        use(slot, asset.id, asset.image_url);
      }),
    fromUrl: (slot: AdvancedImageSlot, url: string) =>
      run(slot, 'url', async () => {
        await ensureSaved();
        const image = await transferAdvancedImage(editor.id, url);
        use(slot, image.asset_id, image.image_url);
      }),
    generate: (slot: AdvancedImageSlot) =>
      run(slot, 'generate', async () => {
        await ensureSaved();
        // 每个图位记着自己的生图会话，再点进去还能看到上次生成的图
        const key = `advanced-editor:studio:${editor.id}:${slot}`;
        const studioId = readLocal(key) ?? (await createStudio.mutateAsync({})).conversation.id;
        writeLocal(key, studioId);
        const back = `${advancedEditorPath(editor.id)}?slot=${slot}`;
        router.push(`/create/studio/${studioId}?creator_return=${encodeURIComponent(back)}`);
      }),
  };
}

/** 从生图页带着选好的图回来：填进对应图位，再把地址里的参数清掉。 */
export function useStudioImageReturn(editor: AdvancedEditorModel) {
  const router = useRouter();
  const search = useSearchParams();
  const slot = advancedImageSlot(search.get('slot'));
  const assetId = slot ? search.get('cover_asset_id') : null;
  const asset = useCreatorCoverQuery(assetId).data?.asset;
  const adopted = useRef<string | null>(null);
  const { addImageUrl, patchDisplay, id } = editor;
  useEffect(() => {
    if (!slot) return;
    if (assetId) {
      if (asset?.id !== assetId || adopted.current === assetId) return;
      adopted.current = assetId;
      addImageUrl(asset.id, asset.image_url);
      patchDisplay({ [slot]: ADVANCED_IMAGE_ASSET_PREFIX + asset.id });
    }
    router.replace(advancedEditorPath(id), { scroll: false });
  }, [slot, assetId, asset, addImageUrl, patchDisplay, id, router]);
}

export function VisualResources({ editor }: { editor: AdvancedEditorModel }) {
  const actions = useImageActions(editor);
  const [urlSlot, setUrlSlot] = useState<AdvancedImageSlot | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const slot = (name: AdvancedImageSlot) => (
    <ImageSlot
      key={name}
      slot={name}
      editor={editor}
      actions={actions}
      onUrl={() => setUrlSlot(name)}
      onZoom={setZoom}
    />
  );
  return (
    <Panel title="视觉资源">
      {slot('cover')}
      <div className="mt-4 grid grid-cols-2 gap-3">
        {slot('background_desktop')}
        {slot('background_mobile')}
      </div>
      {urlSlot ? (
        <UrlSheet
          title={SLOT_TEXT[urlSlot].name}
          busy={actions.busy !== null}
          error={actions.failed?.slot === urlSlot ? actions.failed.message : ''}
          onClose={() => setUrlSlot(null)}
          onSubmit={async (url) => {
            if (await actions.fromUrl(urlSlot, url)) setUrlSlot(null);
          }}
        />
      ) : null}
      <Dialog open={zoom !== null} onOpenChange={(open) => !open && setZoom(null)}>
        <DialogContent className="w-auto max-w-[94vw] border-0 bg-transparent p-0 shadow-none">
          <DialogTitle className="sr-only">查看图片</DialogTitle>
          <DialogDescription className="sr-only">点空白处关闭</DialogDescription>
          {zoom ? (
            <img src={zoom} alt="" className="max-h-[86svh] max-w-full rounded-xl object-contain" />
          ) : null}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function ImageSlot({
  slot,
  editor,
  actions,
  onUrl,
  onZoom,
}: {
  slot: AdvancedImageSlot;
  editor: AdvancedEditorModel;
  actions: ReturnType<typeof useImageActions>;
  onUrl: () => void;
  onZoom: (url: string) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const { name, ratio } = SLOT_TEXT[slot];
  const ref = editor.content.display[slot];
  const assetId = advancedImageAssetId(ref);
  const url = assetId ? editor.imageUrls[assetId] : ref;
  const busy = actions.busy?.slot === slot ? actions.busy.kind : null;
  const cover = slot === 'cover';
  const failed = actions.failed?.slot === slot ? actions.failed.message : '';
  return (
    <div role="group" aria-label={name}>
      <Label
        required={cover}
        extra={
          <button
            type="button"
            onClick={onUrl}
            className="-my-2 min-h-10 shrink-0 whitespace-nowrap text-xs text-primary"
          >
            URL 输入
          </button>
        }
      >
        {name}
      </Label>
      <div className={cn(cover && 'mx-auto w-[206px]')}>
        <div
          className={cn(
            'relative overflow-hidden rounded-2xl border border-border bg-background',
            cover ? 'aspect-[3/4]' : 'h-[132px]'
          )}
        >
          {busy && busy !== 'generate' ? (
            <Loader2
              className="absolute inset-0 m-auto size-6 animate-spin text-primary"
              aria-label="正在保存图片"
            />
          ) : url ? (
            <>
              <button
                type="button"
                aria-label={`查看${name}`}
                onClick={() => onZoom(url)}
                className="absolute inset-0"
              >
                <img src={url} alt="" className="size-full object-cover object-top" />
              </button>
              {cover ? null : (
                <button
                  type="button"
                  aria-label={`移除${name}`}
                  onClick={() => actions.remove(slot)}
                  className="absolute right-0 top-0 grid size-11 place-items-center"
                >
                  <span className="grid size-7 place-items-center rounded-full bg-black/55 text-white">
                    <X className="size-3.5" aria-hidden />
                  </span>
                </button>
              )}
            </>
          ) : (
            <span className="absolute inset-0 grid place-content-center justify-items-center gap-2 text-xs text-muted-foreground">
              <ImagePlus className="size-7" strokeWidth={1.3} aria-hidden />
              {ratio}
            </span>
          )}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <SlotButton
            icon={Upload}
            label="上传"
            name={name}
            disabled={actions.busy !== null}
            onClick={() => picker.current?.click()}
          />
          <SlotButton
            icon={busy === 'generate' ? Loader2 : Sparkles}
            spinning={busy === 'generate'}
            label="生成"
            name={name}
            disabled={actions.busy !== null}
            onClick={() => void actions.generate(slot)}
          />
        </div>
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label={`选择${name}`}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void actions.upload(slot, file);
          }}
        />
        {failed ? (
          <p role="alert" className="mt-2 text-xs leading-5 text-destructive">
            {failed}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function SlotButton({
  icon: Icon,
  label,
  name,
  disabled,
  spinning,
  onClick,
}: {
  icon: typeof Upload;
  label: string;
  name: string;
  disabled: boolean;
  spinning?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`${label}${name}`}
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-secondary/50 text-[12.5px] text-primary disabled:opacity-45"
    >
      <Icon className={cn('size-4', spinning && 'animate-spin')} aria-hidden />
      {label}
    </button>
  );
}

function UrlSheet({
  title,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  title: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (url: string) => Promise<void>;
}) {
  const [url, setUrl] = useState('');
  const valid = /^https:\/\/\S+$/i.test(url.trim());
  return (
    <EditorSheet title={`${title} · URL 输入`} onClose={onClose}>
      <TextField
        label="图片链接"
        hideLabel
        value={url}
        placeholder="https://"
        maxLength={4_000}
        onChange={setUrl}
      />
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        className="mt-3 min-h-12 w-full rounded-xl"
        disabled={!valid || busy}
        onClick={() => void onSubmit(url.trim())}
      >
        {busy ? '正在保存图片…' : '确定'}
      </Button>
    </EditorSheet>
  );
}
