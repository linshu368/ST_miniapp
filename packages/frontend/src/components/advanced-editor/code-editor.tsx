'use client';

import { useEffect, useRef } from 'react';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Annotation, Compartment, EditorState } from '@codemirror/state';
import { EditorView, placeholder as hint } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';

/** 从外面换进来的内容（撤回、说一句就改）不当成作者打的字再报一次 */
const FromOutside = Annotation.define<boolean>();
const color = (name: string, alpha?: string) => `hsl(var(--${name})${alpha ? ` / ${alpha}` : ''})`;

const THEME = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', color: color('foreground'), background: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'ui-monospace, Menlo, Consolas, monospace', lineHeight: '1.65' },
  '.cm-content': { caretColor: color('foreground'), padding: '10px 0' },
  '.cm-cursor': { borderLeftColor: color('foreground') },
  '.cm-gutters': { background: 'transparent', color: color('muted-foreground', '0.6'), border: 0 },
  '.cm-activeLine, .cm-activeLineGutter': { background: color('foreground', '0.05') },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
    { background: color('ring', '0.32') },
  '.cm-selectionMatch': { background: color('ring', '0.2') },
  '.cm-foldPlaceholder': { background: color('secondary'), border: 0, color: 'inherit' },
  '.cm-panels, .cm-tooltip': {
    background: color('popover'),
    color: color('foreground'),
    borderColor: color('border'),
  },
  '.cm-textfield': { background: color('background'), borderColor: color('border') },
  '.cm-button': { background: color('secondary'), color: 'inherit', borderColor: color('border') },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    background: color('primary-fill'),
    color: color('primary-foreground'),
  },
});
const INK = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.tagName, tags.keyword, tags.className], color: color('rose') },
    { tag: [tags.attributeName, tags.propertyName], color: color('guide') },
    { tag: [tags.string, tags.attributeValue, tags.color], color: color('success') },
    { tag: [tags.number, tags.unit, tags.bool, tags.atom], color: color('warn') },
    { tag: tags.comment, color: color('muted-foreground', '0.75'), fontStyle: 'italic' },
  ])
);
const WORDS = EditorState.phrases.of({
  Find: '查找',
  Replace: '替换为',
  next: '下一个',
  previous: '上一个',
  all: '全选',
  'match case': '区分大小写',
  regexp: '正则',
  'by word': '整词',
  replace: '替换',
  'replace all': '全部替换',
  close: '关闭',
});

export interface CodeEditorProps {
  label: string;
  language: 'html' | 'css';
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  placeholder?: string;
}

/** 只在电脑上加载，体积不小；手机用普通输入框。 */
export default function CodeEditor({
  label,
  language,
  value,
  onChange,
  readOnly = false,
  placeholder = '',
}: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lock = useRef(new Compartment());
  const report = useRef(onChange);
  report.current = onChange;
  const first = useRef({ label, language, value, readOnly, placeholder });

  useEffect(() => {
    const start = first.current;
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: start.value,
        extensions: [
          basicSetup,
          start.language === 'html' ? html() : css(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': start.label }),
          hint(start.placeholder),
          THEME,
          INK,
          WORDS,
          lock.current.of(EditorState.readOnly.of(start.readOnly)),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            if (update.transactions.some((change) => change.annotation(FromOutside))) return;
            report.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      view.current = null;
      editor.destroy();
    };
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === value) return;
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: value },
      annotations: FromOutside.of(true),
    });
  }, [value]);
  useEffect(() => {
    view.current?.dispatch({
      effects: lock.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  return <div ref={host} className="h-full min-h-0 [&_.cm-editor]:h-full" />;
}
