'use client';

import { WifiOff } from 'lucide-react';
import { RECHARGE_PAGE_DISPLAY, type PaymentType } from '@miniapp/shared';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { formatYuanShort, paymentTypeLabel } from '@/lib/utils/payment';

interface TelegramVpnNoticeDialogProps {
  open: boolean;
  paymentType: PaymentType;
  priceCents: number | undefined;
  pending: boolean;
  arrivalText?: string;
  onDismiss: () => void;
  onConfirm: () => void;
}

/**
 * Telegram 端支付前网络提醒：提示用户关闭 VPN 全局模式或切至亚洲节点，
 * 避免跨区代理导致支付宝/微信收银台打不开或加载过慢。
 */
export function TelegramVpnNoticeDialog({
  open,
  paymentType,
  priceCents,
  pending,
  arrivalText = '付完返回本页，星尘自动到账',
  onDismiss,
  onConfirm,
}: TelegramVpnNoticeDialogProps) {
  const amountLabel =
    priceCents !== undefined
      ? `${paymentTypeLabel(paymentType)} ¥${formatYuanShort(priceCents)}`
      : paymentTypeLabel(paymentType);

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onDismiss())}>
      <DialogContent
        showCloseButton={false}
        className="w-[calc(100%-2rem)] max-w-[360px] gap-0 rounded-[24px] border border-border bg-card p-5 text-left text-foreground shadow-2xl dark:border-white/[0.08] dark:bg-[#221c20] dark:text-[#f2ece5]"
      >
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/12 px-3 py-1 text-[12px] font-medium text-destructive dark:bg-[#3a2629] dark:text-[#d88985]">
            <WifiOff className="size-3.5 shrink-0" aria-hidden />
            支付跳转前提
          </span>
          <span className="text-[13px] font-medium tabular-nums text-muted-foreground dark:text-[#aba09f]">
            {amountLabel}
          </span>
        </div>

        <DialogTitle className="mt-4 text-[20px] font-semibold leading-7 tracking-[-0.01em] text-foreground dark:text-[#f5efe8]">
          请确认 VPN 节点与模式
        </DialogTitle>
        <DialogDescription className="mt-2.5 text-[13px] leading-[1.65] text-muted-foreground dark:text-[#a89e9d]">
          若开着
          VPN，请确保未开启全局模式（建议规则分流），或切换至亚洲节点（如香港、新加坡、日本），避免因网络原因无法打开支付宝/微信收银台。
        </DialogDescription>

        <div className="mt-4 space-y-3 rounded-[16px] border border-border bg-secondary/70 px-4 py-3.5 text-[13px] leading-5 dark:border-white/[0.08] dark:bg-white/[0.03]">
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-[#8f8584]">第一步</span>
            <span className="text-right font-medium text-primary dark:text-[#d8b27c]">
              关闭全局模式，或切换至亚洲节点
            </span>
          </div>
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-[#8f8584]">第二步</span>
            <span className="text-right font-medium text-foreground dark:text-[#f2ece5]">
              回到本页，点下方按钮跳转付款
            </span>
          </div>
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-[#8f8584]">第三步</span>
            <span className="text-right text-muted-foreground dark:text-[#9c9291]">
              {arrivalText}
            </span>
          </div>
        </div>

        <Button
          type="button"
          disabled={pending}
          onClick={onConfirm}
          className="mt-5 h-[52px] w-full rounded-[16px] text-[15px] font-semibold text-[#292119] shadow-none transition-colors hover:brightness-105 disabled:opacity-60"
          style={{ backgroundColor: RECHARGE_PAGE_DISPLAY.buttonColor }}
        >
          {pending ? '正在前往支付…' : '已确认网络，继续支付'}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
