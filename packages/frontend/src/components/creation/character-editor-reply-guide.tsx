'use client';

import { CARD_REPLY_GUIDE_MAX_LENGTH } from '@miniapp/shared';
import { cn } from '@/lib/utils';
import { INPUT } from './character-editor-fields';
import type { EditorModel } from './use-character-editor';

/** 作者的「回复要求与偏好」：选填，每轮进主体模板。只讲机制，不举例、不规定写什么。 */
export function CharacterEditorReplyGuide({ model }: { model: EditorModel }) {
  const { local, draft, busy } = model;
  const value = draft.replyGuide ?? '';
  return (
    <section id="creator-section-replyGuide" className="mt-6 border-t border-border/70 pt-5">
      <div className="flex min-h-8 items-center">
        <label
          htmlFor="creator-replyGuide"
          className="scroll-mt-5 text-sm font-medium text-foreground"
        >
          回复要求与偏好
          <span className="ml-2 text-[11px] font-normal text-muted-foreground">选填</span>
        </label>
      </div>
      <p className="mt-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2.5 text-[12.5px] leading-5 text-foreground">
        <b className="font-semibold text-primary">很重要：</b>
        玩家每轮回复前，模型都会参照这里的内容。
      </p>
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
