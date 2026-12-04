'use client';

import { ImagePlus } from 'lucide-react';
import { useRef } from 'react';

export const UNSUPPORTED_REFERENCE_NOTICE = '当前模型不支持参考图，可切换为 Seedream V5 PRO 模型';

/**
 * 当前模型不支持参考图时自动换到的模型：用户 2026-12-04 指定 Seedream V5 Pro，
 * 它下架时取第一个支持图生图的模型；都没有则返回 undefined（照旧提示不支持）。
 */
export function referenceCapableModel<T extends { id: string; supports_i2i: boolean }>(
  models: readonly T[]
): T | undefined {
  return (
    models.find((item) => item.id === 'seedream-v5-pro' && item.supports_i2i) ??
    models.find((item) => item.supports_i2i)
  );
}

export function StudioReferencePicker({
  supportsReference,
  onChoose,
  onNotice,
  unsupportedNotice = UNSUPPORTED_REFERENCE_NOTICE,
  disabled = false,
}: {
  supportsReference: boolean;
  unsupportedNotice?: string;
  disabled?: boolean;
  onChoose: (file?: File) => Promise<void>;
  onNotice: (message: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement | null>(null);

  return (
    <>
      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(event) => {
          void onChoose(event.target.files?.[0]);
          event.currentTarget.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => {
          if (!supportsReference) {
            onNotice(unsupportedNotice);
            return;
          }
          fileInput.current?.click();
        }}
        aria-label="添加参考图"
        disabled={disabled}
        title={supportsReference ? '添加参考图' : unsupportedNotice}
        className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-background/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
      >
        <ImagePlus className="size-5" aria-hidden />
      </button>
    </>
  );
}
