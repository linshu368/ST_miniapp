'use client';

import { Link2, Sparkles } from 'lucide-react';
import { RECHARGE_PAGE_DISPLAY } from '@miniapp/shared';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useBioLinkStatusQuery } from '@/lib/api/bio-link';
import { copyAndOpenBioSheet } from '@/lib/bio-link/sheet-store';

/**
 * 充值页「星尘不足」提示。第二个按钮是简介挂链接（12-10 起替换原「邀请好友得星尘」）：
 * 一键复制并打开复制抽屉；功能关闭、身份不支持或已经挂上时不出现。
 */
export function InsufficientCreditsDialog({
  open,
  notice,
  onDismiss,
}: {
  open: boolean;
  notice: string | undefined;
  onDismiss: () => void;
}) {
  const bioLink = useBioLinkStatusQuery({ enabled: open });
  const bio = bioLink.data;
  const showBio = Boolean(bio?.enabled && bio.link && bio.state !== 'linked');

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onDismiss())}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-2xl border-border bg-popover text-popover-foreground">
        <DialogHeader className="items-center text-center">
          <div
            className="mb-2 flex h-12 w-12 items-center justify-center rounded-full"
            style={{
              color: RECHARGE_PAGE_DISPLAY.balanceColor,
              backgroundColor: `${RECHARGE_PAGE_DISPLAY.balanceColor}26`,
            }}
          >
            <Sparkles className="h-6 w-6" aria-hidden />
          </div>
          <DialogTitle>星尘不足</DialogTitle>
          <DialogDescription className="pt-1 leading-6 text-muted-foreground">
            {notice}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
          <DialogClose asChild>
            <Button
              className="w-full rounded-xl font-bold text-primary-foreground"
              style={{ backgroundColor: RECHARGE_PAGE_DISPLAY.buttonColor }}
            >
              选择套餐
            </Button>
          </DialogClose>
          {showBio && bio ? (
            <Button
              variant="outline"
              className="w-full rounded-xl border-rose/40 bg-transparent font-bold text-rose hover:bg-rose/10 hover:text-rose"
              onClick={() => {
                // 复制要在点击的同步栈里；先复制再关提示、开抽屉
                copyAndOpenBioSheet(bio.bio_text);
                onDismiss();
              }}
            >
              <Link2 className="mr-1.5 size-4" aria-hidden />
              简介挂链接，每月白给 {bio.monthly_credits} 星尘
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
