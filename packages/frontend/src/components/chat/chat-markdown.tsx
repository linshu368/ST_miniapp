'use client';

import { memo, useMemo } from 'react';
import DOMPurify, { type Config as SanitizeConfig } from 'dompurify';
import { Converter } from 'showdown';
import { replaceUserPlaceholder, stripLegacyPanelBlocks } from '@miniapp/shared';

import { useUserProfileStore } from '@/stores/user-profile-store';

// 模型输出里最常见的就是这四类：强调、列表、引用体旁白、分段。
// 表格与图片刻意不开——角色扮演场景用不到，开着只是扩大 XSS 面。
const converter = new Converter({
  simpleLineBreaks: true,
  strikethrough: true,
  literalMidWordUnderscores: true,
  tables: false,
  ghCodeBlocks: true,
});

const SANITIZE_OPTIONS: SanitizeConfig = {
  ALLOWED_TAGS: [
    'p',
    'br',
    'strong',
    'em',
    'del',
    'code',
    'pre',
    'blockquote',
    'ul',
    'ol',
    'li',
    'h3',
    'h4',
    'hr',
  ],
  // 一个属性都不放。角色扮演的正文里没有需要属性的场景，允许列表越短越好审
  ALLOWED_ATTR: [],
};

export const CHAT_MARKDOWN_CLASS =
  'chat-markdown text-[15px] leading-[1.75] [&>hr:first-child]:hidden [&>style:first-child+hr]:hidden [&_blockquote]:border-l-2 [&_blockquote]:border-primary/40 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[13px] [&_em]:text-muted-foreground [&_h3]:mt-3 [&_h3]:text-[15px] [&_h3]:font-semibold [&_h4]:mt-2 [&_h4]:font-semibold [&_li]:my-0.5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5';

function renderMarkdownHtml(text: string, storyName: string): string {
  // dompurify 需要真实 DOM。本组件只在客户端拿到会话数据后才有内容可渲染，
  // 真跑到服务端说明前提变了——那就什么都不输出，绝不放未净化的 HTML 过去。
  if (typeof window === 'undefined') return '';
  // 旧版状态栏、记忆栏不再显示（改由聊天页右侧面板展示）。
  const rendered = replaceUserPlaceholder(stripLegacyPanelBlocks(text), storyName);
  return DOMPurify.sanitize(converter.makeHtml(rendered), SANITIZE_OPTIONS);
}

/**
 * 按空行（\n\n）切分流式正文，同时跟踪未闭合的围栏代码块（``` / ~~~），
 * 确保不会在代码块内部错误切断；前置已完成段落可独立 memo，流式复杂度由 O(L^2) 降至 O(L)。
 */
export function splitStreamingBlocks(text: string): string[] {
  const lines = text.split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  for (const line of lines) {
    const trimmed = line.trimStart();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      const char = marker[0] as '`' | '~';
      if (fenceChar === null) {
        fenceChar = char;
        fenceLen = marker.length;
      } else if (
        char === fenceChar &&
        marker.length >= fenceLen &&
        trimmed.slice(marker.length).trim() === ''
      ) {
        fenceChar = null;
        fenceLen = 0;
      }
      current.push(line);
      continue;
    }

    if (fenceChar === null && line.trim() === '') {
      if (current.length > 0) {
        blocks.push(current.join('\n'));
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) blocks.push(current.join('\n'));
  return blocks;
}

const MarkdownBlock = memo(function MarkdownBlock({
  content,
  storyName,
}: {
  content: string;
  storyName: string;
}) {
  const html = useMemo(() => renderMarkdownHtml(content, storyName), [content, storyName]);
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
});

/**
 * 渲染模型输出。
 *
 * memo 的比较键是 `content`：流式期间父组件每帧重渲染，但只有正在生成的那条内容在变，
 * 历史消息不该跟着重新 makeHtml + sanitize。流式自身按已完成段落独立 memo，避免整段 O(L^2) 重复解析。
 */
export const ChatMarkdown = memo(function ChatMarkdown({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  const storyName = useUserProfileStore((s) => s.storyName);
  const streamingBlocks = useMemo(
    () => (streaming && content.includes('\n\n') ? splitStreamingBlocks(content) : null),
    [content, streaming]
  );
  const fullHtml = useMemo(
    () => (streamingBlocks ? '' : renderMarkdownHtml(content, storyName)),
    [streamingBlocks, content, storyName]
  );

  if (streamingBlocks && streamingBlocks.length > 1) {
    return (
      <div className={CHAT_MARKDOWN_CLASS}>
        {streamingBlocks.map((block, index) => (
          <MarkdownBlock key={index} content={block} storyName={storyName} />
        ))}
      </div>
    );
  }

  return <div className={CHAT_MARKDOWN_CLASS} dangerouslySetInnerHTML={{ __html: fullHtml }} />;
});
