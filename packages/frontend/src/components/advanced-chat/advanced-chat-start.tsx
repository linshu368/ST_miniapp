'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { advancedOpeningText, applyAdvancedMacros, type AdvancedChatView } from '@miniapp/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { AdvancedFrame } from './advanced-frame';
import { OutsideContent } from './advanced-stage';

/** 引导页单独一层：发送失败会回到这里，填好的内容必须还在，所以只隐藏、不卸载。 */
export function AdvancedGuide({
  html,
  sessionId,
  hidden,
  copied,
  sending,
  onCopy,
  onDismiss,
  onStart,
}: {
  html: string;
  sessionId: string;
  hidden: boolean;
  copied: string | null;
  sending: boolean;
  onCopy: (text: string) => void;
  onDismiss: () => void;
  onStart: (text: string) => void;
}) {
  return (
    <div
      // 引导页自己没铺满的地方（比如滚动条那一条）不能透出对话的背景图
      className={cn('absolute inset-0 z-10 flex flex-col bg-background', hidden && 'hidden')}
      data-testid="advanced-guide"
    >
      <AdvancedFrame
        fit={false}
        html={html}
        title="引导页"
        frameKey={`guide-${sessionId}`}
        onCopy={onCopy}
        className="min-h-0 flex-1"
      />
      {copied && !hidden ? (
        // 排在引导页下面，不盖住它：作者自己的「已复制」提示也多半贴着底
        <OutsideContent place="dock">
          <div
            role="status"
            className="mx-2.5 mt-2 flex items-center gap-2 rounded-2xl border border-primary/30 bg-card py-2 pl-3.5 pr-1.5 text-[13px] text-card-foreground"
          >
            <span className="min-w-0 flex-1">已复制开始信息</span>
            <Button
              type="button"
              className="min-h-10 rounded-xl px-3.5 text-[13px]"
              disabled={sending}
              onClick={() => onStart(copied)}
            >
              发送并开始游戏
            </Button>
            <button
              type="button"
              aria-label="关闭"
              onClick={onDismiss}
              className="flex size-10 items-center justify-center text-muted-foreground"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        </OutsideContent>
      ) : null}
    </div>
  );
}

export function GuideCollapsed({ onExpand }: { onExpand: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3.5 px-6 text-center">
      <p className="text-[13px] text-muted-foreground">引导页已收起，直接在下方输入即可开始对话</p>
      <Button type="button" variant="outline" className="min-h-11 rounded-xl" onClick={onExpand}>
        展开引导
      </Button>
    </div>
  );
}

/** 顶栏上的「收起」：收起后再展开要从头填，所以先问一句 */
export function CollapseGuideButton({ onCollapse }: { onCollapse: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setAsking(true)}
        // 作者可能点名改了顶栏底色，字色跟着顶栏走才看得清
        className="min-h-11 whitespace-nowrap px-1.5 text-[13px] opacity-80"
      >
        收起
      </button>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent
          showCloseButton={false}
          className="w-[calc(100%-2rem)] rounded-2xl bg-card p-5"
        >
          <DialogTitle className="text-base">收起引导页？</DialogTitle>
          <DialogDescription>已填写的内容不会保留</DialogDescription>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" className="min-h-11" onClick={() => setAsking(false)}>
              取消
            </Button>
            <Button
              className="min-h-11 rounded-xl px-5"
              onClick={() => {
                setAsking(false);
                onCollapse();
              }}
            >
              收起
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 没有引导页时选一条开场白；点了就当作玩家说的第一句发出去。 */
export function AdvancedOpenings({
  view,
  disabled,
  onSelect,
}: {
  view: AdvancedChatView;
  disabled: boolean;
  onSelect: (content: string, index: number) => void;
}) {
  const fill = (text: string) =>
    applyAdvancedMacros(text, { title: view.title, now: new Date() }).trim();
  const openings = view.openings
    .map((opening, index) => ({ index, sent: advancedOpeningText(opening), ...opening }))
    .filter(({ sent }) => sent);
  if (!openings.length) {
    return (
      <p className="m-auto px-6 text-center text-[13px] text-muted-foreground">
        没有开场白，直接说第一句
      </p>
    );
  }
  return (
    <div className="chat-scroll chat-scroll-area min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-6">
      <h2 className="mb-3 text-center text-[17px] font-semibold">选择开场白</h2>
      {openings.map(({ sent, user, ai, index }) => (
        <button
          key={index}
          type="button"
          disabled={disabled}
          onClick={() => onSelect(sent, index)}
          className="bd-opening mt-2.5 block w-full rounded-2xl border border-border bg-card px-4 py-3.5 text-left text-[14.5px] leading-relaxed text-card-foreground active:border-primary/50 disabled:opacity-60"
        >
          <span className="line-clamp-6 whitespace-pre-wrap break-words">{fill(sent)}</span>
          {user.trim() && ai.trim() ? (
            <span className="mt-1.5 line-clamp-3 whitespace-pre-wrap break-words text-[12.5px] text-muted-foreground">
              {fill(ai)}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}
