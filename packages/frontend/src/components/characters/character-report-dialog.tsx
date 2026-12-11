'use client';

import { useEffect, useId, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Check, ImagePlus, Loader2, X } from 'lucide-react';
import {
  CHARACTER_REPORT_REASONS,
  CHARACTER_REPORT_REASON_LABELS,
  MAX_CHARACTER_REPORT_DETAIL_CHARS,
  MAX_CHARACTER_REPORT_IMAGES,
  MIN_CHARACTER_REPORT_DETAIL_CHARS,
  SubmitCharacterReportSchema,
  type CharacterReportReason,
  type SubmitCharacterReportRequest,
} from '@miniapp/shared';

import { ApiClientError } from '@/lib/api/client';
import { prepareSupportImage, type PreparedSupportImage } from '@/lib/utils/support-image';
import { cn } from '@/lib/utils';

const REASON_PLACEHOLDERS: Record<CharacterReportReason, string> = {
  plagiarism:
    '请填写原卡名称/原作者、站外原帖出处，或指出被抄袭的具体部分（如封面、简介、开场白、设定等），方便客服快速核实。',
  violation: '请说明该角色卡具体违规的内容位置（如封面、简介、开场白或对话表现）。',
  spam: '请说明该角色卡出现的广告引流、站外转账或诈骗信息。',
  other: '请详细描述你发现的问题，方便人工客服核查。',
};

function createReportUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface CharacterReportDialogProps {
  characterName: string;
  authorName?: string;
  onSubmitReport: (input: SubmitCharacterReportRequest) => Promise<unknown>;
  onClose: () => void;
  returnFocus?: () => void;
  prepareImage?: (file: File) => Promise<PreparedSupportImage>;
}

function useCharacterReportForm({
  onSubmitReport,
  prepareImage,
}: {
  onSubmitReport: (input: SubmitCharacterReportRequest) => Promise<unknown>;
  prepareImage: (file: File) => Promise<PreparedSupportImage>;
}) {
  const [reason, setReason] = useState<CharacterReportReason>('plagiarism');
  const [detail, setDetail] = useState('');
  const [images, setImages] = useState<PreparedSupportImage[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reportIdRef = useRef<string>(createReportUuid());
  const imagesRef = useRef<PreparedSupportImage[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  imagesRef.current = images;

  useEffect(() => {
    return () => {
      for (const item of imagesRef.current) {
        if (item.previewUrl.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const pickFiles = async (fileList: FileList | null) => {
    if (fileInputRef.current) fileInputRef.current.value = '';
    const remaining = MAX_CHARACTER_REPORT_IMAGES - images.length;
    if (!fileList || fileList.length === 0 || remaining <= 0) return;

    setError(null);
    setPreparing(true);
    try {
      const next: PreparedSupportImage[] = [];
      for (const file of Array.from(fileList).slice(0, remaining)) {
        next.push(await prepareImage(file));
      }
      setImages((prev) => [...prev, ...next].slice(0, MAX_CHARACTER_REPORT_IMAGES));
    } catch (err) {
      setError(err instanceof Error ? err.message : '图片处理失败，请换一张试试');
    } finally {
      setPreparing(false);
    }
  };

  const removeImage = (index: number) => {
    setImages((prev) => {
      const removed = prev[index];
      if (removed?.previewUrl.startsWith('blob:')) URL.revokeObjectURL(removed.previewUrl);
      return prev.filter((_, idx) => idx !== index);
    });
  };

  const updateDetail = (next: string) => {
    setDetail(next);
    if (error && next.trim().length >= MIN_CHARACTER_REPORT_DETAIL_CHARS) setError(null);
  };

  const submit = async () => {
    if (submitting || preparing) return;
    const trimmed = detail.trim();
    if (trimmed.length < MIN_CHARACTER_REPORT_DETAIL_CHARS) {
      setError(`请至少填写 ${MIN_CHARACTER_REPORT_DETAIL_CHARS} 个字的原因说明，方便人工客服核查`);
      return;
    }
    const parsed = SubmitCharacterReportSchema.safeParse({
      report_id: reportIdRef.current,
      reason,
      detail: trimmed,
      images: images.map((item) => ({ data_base64: item.base64 })),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? '填写内容有误，请检查后重试');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onSubmitReport(parsed.data);
      setSubmitted(true);
    } catch (err) {
      setError(
        err instanceof ApiClientError && err.message
          ? err.message
          : '举报暂时没发出去，填写的内容已保留，请再试一次'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return {
    reason,
    setReason,
    detail,
    updateDetail,
    images,
    preparing,
    submitting,
    submitted,
    error,
    fileInputRef,
    pickFiles,
    removeImage,
    submit,
  };
}

export function CharacterReportDialog({
  characterName,
  authorName,
  onSubmitReport,
  onClose,
  returnFocus,
  prepareImage = prepareSupportImage,
}: CharacterReportDialogProps) {
  const form = useCharacterReportForm({ onSubmitReport, prepareImage });
  const handleClose = () => {
    if (!form.submitting) onClose();
  };

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          onClick={handleClose}
          className="fixed inset-0 z-[70] bg-black/75 data-[state=open]:animate-in data-[state=open]:fade-in-0"
        />
        <DialogPrimitive.Content
          data-character-report-dialog
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            if (!returnFocus) return;
            event.preventDefault();
            returnFocus();
          }}
          className={cn(
            'fixed left-1/2 top-1/2 z-[71] flex max-h-[78%] w-[calc(100%-32px)] max-w-[368px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[24px]',
            'border border-border bg-card text-foreground shadow-[0_24px_60px_rgba(0,0,0,0.55)]',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95'
          )}
        >
          {form.submitted ? (
            <SubmittedConfirmationView onClose={onClose} />
          ) : (
            <ReportFormPanel
              characterName={characterName}
              authorName={authorName}
              form={form}
              onClose={handleClose}
            />
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function ReportFormPanel({
  characterName,
  authorName,
  form,
  onClose,
}: {
  characterName: string;
  authorName?: string;
  form: ReturnType<typeof useCharacterReportForm>;
  onClose: () => void;
}) {
  const detailId = useId();
  return (
    <>
      <ReportDialogHeader
        characterName={characterName}
        authorName={authorName}
        disabled={form.submitting}
        onClose={onClose}
      />

      <div
        data-character-report-body
        className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-4 py-3.5"
      >
        <ReasonSelector value={form.reason} disabled={form.submitting} onChange={form.setReason} />

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor={detailId} className="font-medium text-foreground">
              2. 原因与证据说明 <span className="text-[hsl(var(--rose))]">*</span>
            </label>
            <span className="tabular-nums text-muted-foreground">
              {form.detail.length} / {MAX_CHARACTER_REPORT_DETAIL_CHARS}
            </span>
          </div>
          <textarea
            id={detailId}
            rows={4}
            maxLength={MAX_CHARACTER_REPORT_DETAIL_CHARS}
            disabled={form.submitting}
            value={form.detail}
            onChange={(event) => form.updateDetail(event.target.value)}
            placeholder={REASON_PLACEHOLDERS[form.reason]}
            className="w-full resize-none rounded-2xl border border-border bg-background px-3 py-2.5 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-55"
          />
        </div>

        <EvidenceImagesSection
          images={form.images}
          preparing={form.preparing}
          disabled={form.submitting}
          fileInputRef={form.fileInputRef}
          onPickFiles={form.pickFiles}
          onRemoveImage={form.removeImage}
        />

        {form.error ? (
          <p role="alert" className="text-xs font-medium leading-relaxed text-[hsl(var(--rose))]">
            {form.error}
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2.5 border-t border-border bg-card px-4 py-3">
        <button
          type="button"
          disabled={form.submitting}
          onClick={onClose}
          className="h-10 shrink-0 rounded-xl border border-border px-4 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-45"
        >
          取消
        </button>
        <button
          type="button"
          disabled={form.submitting || form.preparing}
          onClick={() => void form.submit()}
          className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 active:scale-[0.99] disabled:opacity-55"
        >
          {form.submitting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          {form.submitting ? '正在提交…' : '提交人工审核'}
        </button>
      </div>
    </>
  );
}

function ReportDialogHeader({
  characterName,
  authorName,
  disabled,
  onClose,
}: {
  characterName: string;
  authorName?: string;
  disabled: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-[hsl(var(--rose)/0.12)] via-transparent to-transparent px-4 pb-3 pt-4">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center rounded-full bg-[hsl(var(--rose)/0.15)] px-2 py-0.5 text-[11px] font-semibold text-[hsl(var(--rose))]">
            人工审核
          </span>
          <DialogPrimitive.Title className="truncate text-[15px] font-semibold text-foreground">
            举报角色卡
          </DialogPrimitive.Title>
        </div>
        <p className="mt-1 truncate text-xs text-muted-foreground">
          举报对象：{characterName}
          {authorName ? `（作者：${authorName}）` : ''}
        </p>
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={onClose}
        aria-label="关闭举报弹窗"
        className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-secondary/70 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-45"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

function ReasonSelector({
  value,
  disabled,
  onChange,
}: {
  value: CharacterReportReason;
  disabled: boolean;
  onChange: (reason: CharacterReportReason) => void;
}) {
  return (
    <div className="space-y-1.5">
      <span className="block text-xs font-medium text-foreground">1. 举报类型</span>
      <div role="radiogroup" aria-label="举报类型" className="grid grid-cols-2 gap-2">
        {CHARACTER_REPORT_REASONS.map((item) => {
          const selected = item === value;
          return (
            <button
              key={item}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(item)}
              className={cn(
                'flex h-9 items-center justify-center rounded-xl border px-2.5 text-xs font-medium transition-colors disabled:opacity-50',
                selected
                  ? 'border-primary bg-primary/15 text-primary'
                  : 'border-border bg-secondary/50 text-foreground/85 hover:bg-secondary'
              )}
            >
              {CHARACTER_REPORT_REASON_LABELS[item]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function EvidenceImagesSection({
  images,
  preparing,
  disabled,
  fileInputRef,
  onPickFiles,
  onRemoveImage,
}: {
  images: PreparedSupportImage[];
  preparing: boolean;
  disabled: boolean;
  fileInputRef: React.RefObject<HTMLInputElement>;
  onPickFiles: (files: FileList | null) => Promise<void>;
  onRemoveImage: (index: number) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-foreground">3. 截图证据（推荐上传，最多 3 张）</span>
        <span className="tabular-nums text-muted-foreground">
          {images.length} / {MAX_CHARACTER_REPORT_IMAGES}
        </span>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        hidden
        onChange={(event) => void onPickFiles(event.target.files)}
      />

      <div className="grid grid-cols-3 gap-2">
        {images.map((item, idx) => (
          <div
            key={`${idx}-${item.previewUrl}`}
            className="relative aspect-square overflow-hidden rounded-xl border border-border bg-background"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.previewUrl}
              alt={`证据截图 ${idx + 1}`}
              className="size-full object-cover"
            />
            <button
              type="button"
              disabled={disabled}
              onClick={() => onRemoveImage(idx)}
              aria-label={`移除截图 ${idx + 1}`}
              className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-black/75 text-white transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              <X className="size-3" aria-hidden />
            </button>
          </div>
        ))}

        {images.length < MAX_CHARACTER_REPORT_IMAGES ? (
          <button
            type="button"
            disabled={disabled || preparing}
            onClick={() => fileInputRef.current?.click()}
            className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border bg-secondary/40 text-xs text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground disabled:opacity-50"
          >
            {preparing ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <ImagePlus className="size-4" aria-hidden />
            )}
            <span>{preparing ? '处理中' : '上传截图'}</span>
          </button>
        ) : null}
      </div>

      <p className="text-[11px] leading-4 text-muted-foreground">
        可附原卡首发时间、开场白或设定撞车对比图，支持 JPG / PNG / WebP / GIF
      </p>
    </div>
  );
}

function SubmittedConfirmationView({ onClose }: { onClose: () => void }) {
  return (
    <div className="space-y-4 p-5 text-center">
      <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-primary/15 text-primary">
        <Check className="size-5" strokeWidth={2.4} aria-hidden />
      </div>
      <div className="space-y-1.5">
        <DialogPrimitive.Title className="text-base font-semibold text-foreground">
          举报已提交人工审核
        </DialogPrimitive.Title>
        <p className="text-xs leading-relaxed text-muted-foreground">
          举报内容与截图已同步至你的客服会话。运营核实建卡时间与原稿后将及时处理，回复时「我的 -
          客服」会亮起红点提醒你。
        </p>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="h-10 w-full rounded-xl bg-primary text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 active:scale-[0.99]"
      >
        知道了
      </button>
    </div>
  );
}
