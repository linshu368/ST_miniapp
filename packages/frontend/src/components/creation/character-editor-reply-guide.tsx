'use client';

import { useState } from 'react';
import { CARD_REPLY_GUIDE_MAX_LENGTH } from '@miniapp/shared';
import { HelpButton } from '@/components/ui/help-button';
import { cn } from '@/lib/utils';
import { INPUT } from './character-editor-fields';
import type { EditorModel } from './use-character-editor';

/**
 * 作者的「回复要求与偏好」：选填，每轮进主体模板。
 * 说明只讲它和背景、预设的区别（位置：背景/预设在对话最前面，这里每轮紧跟玩家最新一句），
 * 不举例、不规定写什么；玩家能看到、能关放进问号。
 */
export function CharacterEditorReplyGuide({ model }: { model: EditorModel }) {
  const { local, draft, busy } = model;
  const value = draft.replyGuide ?? '';
  const [helpOpen, setHelpOpen] = useState(false);
  return (
    <section id="creator-section-replyGuide" className="mt-6 border-t border-border/70 pt-5">
      <div className="flex min-h-8 items-center gap-1">
        <label
          htmlFor="creator-replyGuide"
          className="scroll-mt-5 text-sm font-medium text-foreground"
        >
          回复要求与偏好
          <span className="ml-2 text-[11px] font-normal text-muted-foreground">选填</span>
        </label>
        <HelpButton
          label="回复要求与偏好"
          open={helpOpen}
          onToggle={() => setHelpOpen((open) => !open)}
        />
      </div>
      <p className="mt-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2.5 text-[12.5px] leading-5 text-foreground">
        <b className="font-semibold text-primary">很重要：</b>
        背景和预设放在对话最前面，聊得越久离 AI 越远；这里的内容每一轮都紧跟玩家最新一句发给
        AI，它写每条回复前都会重新看一遍。
      </p>
      {helpOpen ? <ReplyGuideHelp /> : null}
      <textarea
        id="creator-replyGuide"
        aria-label="回复要求与偏好"
        className={cn(INPUT, 'mt-2.5 resize-y')}
        rows={5}
        value={value}
        maxLength={CARD_REPLY_GUIDE_MAX_LENGTH}
        disabled={busy}
        onChange={(event) =>
          local.update((current) => ({
            ...current,
            draft: { ...current.draft, replyGuide: event.target.value },
          }))
        }
      />
      <p className="mt-1.5 text-right text-[11px] tabular-nums text-muted-foreground">
        {value.length} / {CARD_REPLY_GUIDE_MAX_LENGTH}
      </p>
    </section>
  );
}

const PILL = 'rounded-md border border-border px-1.5 py-px';
const ROW_LABEL = 'w-[58px] shrink-0 text-[11px] text-muted-foreground';

/** 问号说明：用位置示意图讲区别，再交代玩家那边能看到、能关。 */
function ReplyGuideHelp() {
  return (
    <div className="mt-2 space-y-1.5 rounded-xl bg-secondary/70 px-3 py-2.5 text-[12px] leading-5 text-foreground/90">
      <div className="rounded-lg border border-border bg-card px-2.5 py-2 text-[11.5px] leading-[18px]">
        <div className="flex items-center gap-2">
          <span className={ROW_LABEL}>对话最前面</span>
          <span className={cn(PILL, 'text-muted-foreground')}>背景 · 预设</span>
        </div>
        <div className="py-0.5 pl-[66px] text-[11px] text-muted-foreground/70">
          ⋮　第 1 轮 … 第 40 轮
        </div>
        <div className="flex items-center gap-2">
          <span className={ROW_LABEL}>最新一轮</span>
          <span className={PILL}>玩家的话</span>
          <span className={cn(PILL, 'border-primary/45 bg-primary/10 font-semibold text-primary')}>
            回复要求
          </span>
        </div>
        <div className="pl-[66px] pt-0.5 text-foreground/80">↓ AI 从这里接着写</div>
      </div>
      <p>聊得越久，背景和预设离 AI 越远；回复要求每一轮都跟着最新一句走。</p>
      <p>
        玩家能在聊天工具箱里看到这段内容，可以选择关掉；和玩家自己的要求、设置冲突时，以玩家的为准。
      </p>
    </div>
  );
}
