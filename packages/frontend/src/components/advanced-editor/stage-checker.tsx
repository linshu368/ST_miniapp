'use client';

import { useEffect, useRef } from 'react';
import { inspectStage, type StageIssue } from '@/lib/advanced-card/stage-inspect';
import { cardStage, StagePreview } from './stage-preview';
import type { AdvancedEditorModel } from './use-advanced-editor';

/** 气泡出来以后再等一会儿：显示规则换出来的面板稍晚才到 */
const SETTLE_MS = 500;
const GIVE_UP_MS = 5_000;

/** 在看不见的地方按真实大小画一遍再量，作者停在哪个栏目、开没开预览都不影响。 */
export function StageChecker({
  editor,
  css,
  onDone,
}: {
  editor: AdvancedEditorModel;
  /** 还没换上的美化，先画出来检查 */
  css: string;
  onDone: (issues: StageIssue[]) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  useEffect(() => {
    const started = Date.now();
    let ready = 0;
    const timer = window.setInterval(() => {
      const inner = box.current?.querySelector<HTMLIFrameElement>('iframe[title$="预览"]');
      const stage =
        (inner?.contentDocument ?? box.current)?.querySelector('#advanced-chat') ?? null;
      if (!ready && stage?.querySelector('.bd-ai-msg .chat-prose')) ready = Date.now();
      const settled = ready > 0 && Date.now() - ready >= SETTLE_MS;
      if (!settled && Date.now() - started < GIVE_UP_MS) return;
      window.clearInterval(timer);
      let issues: StageIssue[] = [];
      try {
        if (settled && stage) issues = inspectStage(stage);
      } finally {
        // 量的时候出意外只当没查，不能让作者一直等
        done.current(issues);
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div
      ref={box}
      aria-hidden
      className="fixed left-0 top-0 -z-10 w-screen opacity-0 pc:h-[780px] pc:w-[390px]"
      onClickCapture={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <StagePreview stage={{ ...cardStage(editor), custom_css: css }} show="chat" />
    </div>
  );
}
