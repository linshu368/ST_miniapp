'use client';

import { Component, lazy, Suspense, type ReactNode } from 'react';
import type { CodeEditorProps } from './code-editor';
import { chars, Label } from './fields';

const CodeEditor = lazy(() => import('./code-editor'));

/** 电脑上写代码的地方：占满左边剩下的高度。编辑器没加载出来就用普通输入框，不耽误写。 */
export function CodeField({ extra, ...props }: CodeEditorProps & { extra?: ReactNode }) {
  const plain = (
    <textarea
      aria-label={props.label}
      value={props.value}
      readOnly={props.readOnly}
      spellCheck={false}
      onChange={(event) => props.onChange(event.target.value)}
      className="chat-scroll-area size-full resize-none bg-transparent px-4 py-2.5 font-mono text-[13px] leading-[1.65] outline-none"
    />
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Label
        extra={
          <>
            {extra}
            <span>{chars(props.value)}</span>
          </>
        }
      >
        {props.label}
      </Label>
      <div className="min-h-[18rem] flex-1 overflow-hidden rounded-xl border border-border bg-black/20 focus-within:border-primary/50 [html:not(.dark)_&]:bg-card">
        <Fallback plain={plain}>
          <Suspense fallback={plain}>
            <CodeEditor {...props} />
          </Suspense>
        </Fallback>
      </div>
    </div>
  );
}

class Fallback extends Component<{ plain: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.plain : this.props.children;
  }
}
