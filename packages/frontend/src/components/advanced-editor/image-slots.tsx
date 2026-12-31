'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import { ImagePlus, Loader2, Sparkles, Upload, X } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ADVANCED_IMAGE_ASSET_PREFIX,
  ADVANCED_IMAGE_SLOTS,
  advancedImageAssetId,
  advancedImageSlot,
  type AdvancedImageSlot,
} from '@miniapp/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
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
import type { ImageEditor } from './use-editor-session';

const SLOT_TEXT: Record<AdvancedImageSlot, { name: string; ratio: string }> = {
  cover: { name: '封面图', ratio: '2:3' },
  background_desktop: { name: '聊天背景', ratio: '16:9' },
  background_mobile: { name: '移动端背景图', ratio: '9:16' },
};
/** 背景要铺满整屏，按封面的尺寸压会糊 */
const BACKGROUND_MAX_EDGE = 2_048;

/** 三个图位的动作：上传、去生图页、用链接、移除。一次只做一件。 */
function useImageActions(editor: ImageEditor) {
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
    editor.setImage(slot, ADVANCED_IMAGE_ASSET_PREFIX + assetId);
  };
  const ensureSaved = async () => {
    if (!(await editor.flush())) throw new Error('草稿还没存上，稍后再试');
  };

  return {
    busy,
    failed,
    use,
    remove: (slot: AdvancedImageSlot) => editor.setImage(slot, ''),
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
        const image = await editor.transferImage(url);
        use(slot, image.asset_id, image.image_url);
      }),
    generate: (slot: AdvancedImageSlot) =>
      run(slot, 'generate', async () => {
        await ensureSaved();
        // 每个图位记着自己的生图会话，再点进去还能看到上次生成的图
        const key = `advanced-editor:studio:${editor.id}:${slot}`;
        const studioId = readLocal(key) ?? (await createStudio.mutateAsync({})).conversation.id;
        writeLocal(key, studioId);
        const { returnPath } = editor;
        const back = `${returnPath}${returnPath.includes('?') ? '&' : '?'}slot=${slot}`;
        router.push(`/create/studio/${studioId}?creator_return=${encodeURIComponent(back)}`);
      }),
  };
}

/** 从生图页带着选好的图回来：填进对应图位，再把地址里的参数清掉。 */
export function useStudioImageReturn(editor: ImageEditor) {
  const router = useRouter();
  const search = useSearchParams();
  const slot = advancedImageSlot(search.get('slot'));
  const assetId = slot ? search.get('cover_asset_id') : null;
  const asset = useCreatorCoverQuery(assetId).data?.asset;
  const adopted = useRef<string | null>(null);
  const { addImageUrl, setImage, returnPath } = editor;
  useEffect(() => {
    if (!slot) return;
    if (assetId) {
      if (asset?.id !== assetId || adopted.current === assetId) return;
      adopted.current = assetId;
      addImageUrl(asset.id, asset.image_url);
      setImage(slot, ADVANCED_IMAGE_ASSET_PREFIX + asset.id);
    }
    router.replace(returnPath, { scroll: false });
  }, [slot, assetId, asset, addImageUrl, setImage, returnPath, router]);
}

const nameOf = (editor: ImageEditor, slot: AdvancedImageSlot) =>
  editor.imageNames?.[slot] ?? SLOT_TEXT[slot].name;
const slotsOf = ({ images }: ImageEditor) => ADVANCED_IMAGE_SLOTS.filter((slot) => slot in images);

/** 有封面的是卡；MOD 只有两张背景。 */
export function VisualResources({ editor }: { editor: ImageEditor }) {
  const actions = useImageActions(editor);
  const [urlSlot, setUrlSlot] = useState<AdvancedImageSlot | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const hovered = usePasteImage(editor, actions);
  const hasCover = 'cover' in editor.images;
  const slot = (name: AdvancedImageSlot) => (
    <ImageSlot
      key={name}
      slot={name}
      editor={editor}
      actions={actions}
      onUrl={() => setUrlSlot(name)}
      onZoom={setZoom}
      onHover={(over) => {
        hovered.current = over ? name : null;
      }}
    />
  );
  return (
    <Panel title="视觉资源">
      {/* 电脑上三张并排，外层这一格让开，里面两张直接排进来 */}
      <div
        className={cn(
          'roomy:grid roomy:gap-4',
          hasCover ? 'roomy:grid-cols-3' : 'roomy:grid-cols-2'
        )}
      >
        {hasCover ? slot('cover') : null}
        <div className={cn('grid grid-cols-2 gap-3 roomy:contents', hasCover && 'mt-4')}>
          {slot('background_desktop')}
          {slot('background_mobile')}
        </div>
      </div>
      {urlSlot ? (
        <UrlSheet
          title={nameOf(editor, urlSlot)}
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

/** 粘贴图片：鼠标停在哪张就给哪张，没停在图上就给第一张空着的。粘贴文字不受影响。 */
function usePasteImage(editor: ImageEditor, actions: ReturnType<typeof useImageActions>) {
  const hovered = useRef<AdvancedImageSlot | null>(null);
  const paste = useRef<(file: File) => void>(() => undefined);
  paste.current = (file) => {
    const slot = hovered.current ?? slotsOf(editor).find((name) => !editor.images[name]);
    if (slot && !actions.busy) void actions.upload(slot, file);
  };
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find(({ type }) =>
        type.startsWith('image/')
      );
      if (!file) return;
      event.preventDefault();
      paste.current(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);
  return hovered;
}

function UrlButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="-my-2 min-h-10 shrink-0 whitespace-nowrap text-xs text-primary"
    >
      URL 输入
    </button>
  );
}

function EmptySlot({ ratio }: { ratio: string }) {
  return (
    <span className="absolute inset-0 grid place-content-center justify-items-center gap-2 text-xs text-muted-foreground">
      <ImagePlus className="size-7" strokeWidth={1.3} aria-hidden />
      {ratio}
      <span className="hidden roomy:block">拖入或粘贴</span>
    </span>
  );
}

function useFileDrop(onFile: (file: File) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent) => {
        const file = event.dataTransfer.files[0];
        setOver(false);
        if (!file) return;
        event.preventDefault();
        onFile(file);
      },
    },
  };
}

function ImageSlot({
  slot,
  editor,
  actions,
  onUrl,
  onZoom,
  onHover,
}: {
  slot: AdvancedImageSlot;
  editor: ImageEditor;
  actions: ReturnType<typeof useImageActions>;
  onUrl: () => void;
  onZoom: (url: string) => void;
  onHover: (over: boolean) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const drop = useFileDrop((file) => void actions.upload(slot, file));
  const { ratio } = SLOT_TEXT[slot];
  const name = nameOf(editor, slot);
  const ref = editor.images[slot] ?? '';
  const assetId = advancedImageAssetId(ref);
  const url = assetId ? editor.imageUrls[assetId] : ref;
  const busy = actions.busy?.slot === slot ? actions.busy.kind : null;
  const cover = slot === 'cover';
  const failed = actions.failed?.slot === slot ? actions.failed.message : '';
  return (
    <div
      role="group"
      aria-label={name}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      {...drop.handlers}
    >
      <Label required={cover} extra={<UrlButton onClick={onUrl} />}>
        {name}
      </Label>
      <div className={cn(cover && 'mx-auto w-[206px] roomy:w-full')}>
        <div
          className={cn(
            'relative overflow-hidden rounded-2xl border border-border bg-background',
            cover ? 'aspect-[3/4]' : 'h-[132px]',
            'roomy:aspect-auto roomy:h-[17rem]',
            drop.over && 'border-primary ring-2 ring-primary/40'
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
            <EmptySlot ratio={ratio} />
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
