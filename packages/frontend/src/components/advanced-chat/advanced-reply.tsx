'use client';

import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import type { AdvancedReplySegment } from '@miniapp/shared';
import { splitStreamingBlocks } from '@/components/chat/chat-markdown';
import { patchHtml } from '@/lib/advanced-chat/patch-html';
import { renderAdvancedSegment } from '@/lib/advanced-chat/reply-html';
import { cn } from '@/lib/utils';
import { AdvancedFrame } from './advanced-frame';
import type { ReplyLook } from './bubble-style';

/** 春水同名的部件类放在最前，后面是默认样式；作者 CSS 的优先级更高，都能改。 */
export const ADVANCED_PROSE_CLASS = cn(
  'prose chat-prose markdown-body min-w-0 max-w-none break-words text-[length:calc(16px*var(--reply-scale,1))] leading-[var(--advanced-line,1.8)] [overflow-wrap:anywhere]',
  // 有的卡让模型每段都写成 <p>，每段各在一个外层 div 里，所以首尾去边距只能看整条回复的首尾和作者自己的容器
  '[&_p]:my-3 [&>div_*>p:first-child]:mt-0 [&>div_*>p:last-child]:mb-0 [&>div:first-child>p:first-child]:mt-0 [&>div:last-child>p:last-child]:mb-0 [&_strong]:font-semibold',
  '[&_h1]:my-3 [&_h1]:text-[1.35em] [&_h1]:font-semibold [&_h2]:my-3 [&_h2]:text-[1.3em] [&_h2]:font-semibold [&_h3]:my-3 [&_h3]:text-[1.25em] [&_h3]:font-semibold [&_h4]:my-2 [&_h4]:text-[1.125em] [&_h4]:font-semibold',
  '[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1',
  '[&_blockquote]:my-3 [&_blockquote]:border-l-4 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground [&_hr]:my-6 [&_hr]:border-border',
  '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:text-[0.88em] [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_details]:my-3 [&_details]:rounded-xl [&_details]:border [&_details]:border-border [&_details]:bg-card [&_summary]:cursor-pointer [&_summary]:px-3.5 [&_summary]:py-2.5 [&_summary]:font-semibold',
  // 作者没起类名的面板，里面多半是裸文字，给它留出边距；起了类名的由作者的样式管
  '[&_details:not([class])]:px-3.5 [&_details:not([class])>summary]:-mx-3.5 [&_details[open]:not([class])]:pb-3',
  '[&_.advanced-table-scroll]:my-3 [&_.advanced-table-scroll]:overflow-x-auto [&_table]:w-full [&_td]:border [&_td]:border-border [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-border [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left',
  '[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_audio]:max-w-full [&_img]:inline-block [&_img]:max-w-full [&_svg]:inline-block [&_svg]:max-w-full [&_video]:max-w-full',
  '[&_[data-action=append-textinput]]:cursor-pointer'
);

/** 风月的面板排在作者自己的弹性盒里，外边距不会合并；上边距去掉，两块面板才不会隔得太开 */
const FENGYUE_PROSE_CLASS = '[&_[data-custom-tag]>details]:mt-0';

const Segment = memo(function Segment({
  kind,
  source,
  scope,
  keepFont,
}: {
  kind: 'text' | 'html';
  source: string;
  scope: string;
  keepFont: boolean;
}) {
  const { html, css } = useMemo(
    () =>
      renderAdvancedSegment(
        { kind, source },
        { idPrefix: `${scope}-`, scope: `#advanced-chat [data-msg-scope="${scope}"]`, keepFont }
      ),
    [kind, source, scope, keepFont]
  );
  return (
    <>
      {css ? <style>{css}</style> : null}
      {html ? <HtmlBlock html={html} /> : null}
    </>
  );
});

function HtmlBlock({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) patchHtml(ref.current, html);
  }, [html]);
  return <div ref={ref} />;
}

/** 一条回复的几段内容。scope 是这条消息自己的编号，用来隔开不同消息里的 id 和 <style>。 */
export function AdvancedReply({
  segments,
  streaming,
  scope,
  look,
  onCopy,
}: {
  segments: AdvancedReplySegment[];
  streaming: boolean;
  scope: string;
  look: ReplyLook;
  onCopy: (text: string) => void;
}) {
  return (
    <div
      className={cn(ADVANCED_PROSE_CLASS, look.fengyue && FENGYUE_PROSE_CLASS)}
      data-msg-scope={scope}
      data-role="assistant"
    >
      {segments.map(({ kind, source }, index) => {
        if (kind === 'page')
          return (
            <AdvancedFrame
              key={index}
              fit
              html={source}
              title="作者的内容"
              frameKey={`${scope}-${index}`}
              onCopy={onCopy}
            />
          );
        // 写的过程中按段落分开，写好的段落不用重新排版；面板的 key 不变，写完那一刻不会收起重来
        const blocks = streaming && kind === 'text' ? splitStreamingBlocks(source) : [source];
        return blocks.map((block, order) => (
          <Segment
            key={`${index}-${order}`}
            kind={kind}
            source={block}
            scope={scope}
            keepFont={look.fengyue}
          />
        ));
      })}
    </div>
  );
}
