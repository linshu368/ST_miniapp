'use client';

import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import type { AdvancedReplySegment } from '@miniapp/shared';
import { splitStreamingBlocks } from '@/components/chat/chat-markdown';
import { inkReply } from '@/lib/advanced-card/stage-ink';
import { patchHtml } from '@/lib/advanced-chat/patch-html';
import { renderAdvancedSegment } from '@/lib/advanced-chat/reply-html';
import { cn } from '@/lib/utils';
import { AdvancedFrame } from './advanced-frame';
import type { ReplyLook } from './bubble-style';

/**
 * 春水同名的部件类放在最前，后面是默认样式；作者 CSS 的优先级更高，都能改。
 * 字号、行距、各种间距都是在春水手机版上量出来的，作者的面板是照着它们排的。
 */
export const ADVANCED_PROSE_CLASS = cn(
  'prose chat-prose markdown-body min-w-0 max-w-none break-words text-[length:calc(15.75px*var(--reply-scale,1))] leading-[var(--advanced-line,1.6)] [overflow-wrap:anywhere]',
  '[&_p]:my-[0.25em] [&_strong]:font-semibold',
  '[&_:is(h1,h2,h3,h4,h5,h6)]:mb-[0.4em] [&_:is(h1,h2,h3,h4,h5,h6)]:mt-[1em] [&_:is(h1,h2,h3,h4,h5,h6)]:font-[650] [&_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.3] [&_h1]:text-[1.35em] [&_h2]:text-[1.25em] [&_h3]:text-[1.15em] [&_h4]:text-[1.05em]',
  '[&_:is(ul,ol)]:my-[0.25em] [&_:is(ul,ol)]:pl-[24.75px] [&_ul]:list-disc [&_ol]:list-decimal [&_li_:is(ul,ol)]:my-0 [&_li]:my-[4.5px] [&_li]:pl-[6.75px]',
  '[&_blockquote]:my-[0.5em] [&_blockquote]:border-l-[4.5px] [&_blockquote]:border-border [&_blockquote]:pl-[17.5px] [&_blockquote]:font-medium [&_blockquote]:italic [&_blockquote]:text-muted-foreground [&_hr]:my-[0.9em] [&_hr]:border-border',
  '[&_code]:rounded-[4.5px] [&_code]:border [&_code]:border-border/60 [&_code]:bg-muted [&_code]:px-[0.35em] [&_code]:py-[0.15em] [&_code]:text-[0.85em] [&_code]:font-semibold',
  '[&_pre]:my-[0.5em] [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-border/60 [&_pre]:bg-muted [&_pre]:px-3.5 [&_pre]:py-3 [&_pre]:text-[0.857em] [&_pre]:leading-[1.45] [&_pre_code]:border-0 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-[1em] [&_pre_code]:font-normal',
  '[&_details]:my-[0.5em] [&_details]:rounded-[6.75px] [&_details]:border [&_details]:border-border [&_details]:bg-muted/30 [&_summary]:cursor-pointer [&_summary]:px-[13.5px] [&_summary]:py-[9px] [&_summary]:font-medium',
  // 作者没起类名的面板，里面多半是裸文字，给它留出边距（春水没留，字会贴着边框）；起了类名的由作者的样式管
  '[&_details:not([class])]:px-[13.5px] [&_details:not([class])>summary]:-mx-[13.5px] [&_details[open]:not([class])]:pb-2.5',
  // 作者常为了圆角把表格写成「超出就藏起来」，右边几列会看不到：放不下就能左右滑。表头用中性灰，压在什么颜色的面板上都是浅浅一层
  '[&_.advanced-table-scroll]:my-[0.5em] [&_.advanced-table-scroll]:overflow-x-auto [&_table]:!overflow-x-auto [&_table]:w-full [&_table]:leading-[1.5] [&_:is(td,th)]:border [&_:is(td,th)]:border-border [&_:is(td,th)]:px-3 [&_:is(td,th)]:py-1.5 [&_th]:bg-[rgb(128_128_128/0.12)] [&_th]:text-left [&_th]:font-semibold',
  '[&_a]:font-medium [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_audio]:max-w-full [&_img]:my-[9px] [&_img]:inline-block [&_img]:max-w-full [&_img]:rounded-[9px] [&_svg]:inline-block [&_svg]:max-w-full [&_video]:max-w-full',
  // 写在最外层的按大段隔开；出字时一段一块，隔法要和写完后一样。中间可能夹着这一段自带的 <style>
  '[&>div.advanced-text>*]:mb-0 [&>div.advanced-text>*:first-child]:mt-0 [&>div.advanced-text>*+*]:mt-[18px] [&>.advanced-text+.advanced-text]:mt-[18px] [&>.advanced-text+style+.advanced-text]:mt-[18px]',
  '[&_[data-action=append-textinput]]:cursor-pointer'
);

/** 风月的面板排在作者自己的弹性盒里，外边距不会合并；上边距去掉，两块面板才不会隔得太开 */
const FENGYUE_PROSE_CLASS = '[&_[data-custom-tag]>details]:mt-0';

/** 春水只把这两种当成作者自己排的画面，紧挨着放；最外层的 <p>、面板、小节、表格、自造标签都跟正文一样按大段隔开 */
const OWN_LAYOUT = /^<(?:div|center)[\s>]/i;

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
      {html ? <HtmlBlock html={html} outer={kind === 'text' || !OWN_LAYOUT.test(source)} /> : null}
    </>
  );
});

function HtmlBlock({ html, outer }: { html: string; outer: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    patchHtml(ref.current, html);
    inkReply(ref.current);
  }, [html]);
  return <div ref={ref} className={outer ? 'advanced-text' : undefined} />;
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
