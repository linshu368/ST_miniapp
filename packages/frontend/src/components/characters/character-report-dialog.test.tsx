// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CharacterReportDialog } from './character-report-dialog';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function mount(element: React.ReactElement): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
}

afterEach(() => {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
  document.body.innerHTML = '';
});

function findButton(matcher: RegExp | string): HTMLButtonElement {
  const buttons = [...document.body.querySelectorAll('button')];
  const match = buttons.find((button) => {
    const label = `${button.getAttribute('aria-label') ?? ''} ${button.textContent ?? ''}`.trim();
    return typeof matcher === 'string' ? label === matcher : matcher.test(label);
  });
  if (!match) throw new Error(`Button not found: ${String(matcher)}`);
  return match;
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    'value'
  )?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  textarea.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('CharacterReportDialog', () => {
  it('enforces WebView-safe max-h-[78%] + min-h-0 without dvh, validates detail, attaches images, and shows confirmation', async () => {
    const onSubmitReport = vi.fn().mockResolvedValue({ reported: true });
    const onClose = vi.fn();
    const prepareImage = vi.fn(async (file: File) => ({
      base64: Buffer.from(`img:${file.name}:payload-bytes`).toString('base64'),
      previewUrl: `data:image/png;base64,${Buffer.from(file.name).toString('base64')}`,
    }));

    mount(
      <CharacterReportDialog
        characterName="烬雪 · 谢云澜"
        authorName="夜雨搬运号"
        onSubmitReport={onSubmitReport}
        onClose={onClose}
        prepareImage={prepareImage}
      />
    );

    const dialog = document.body.querySelector('[data-character-report-dialog]')!;
    const scrollBody = document.body.querySelector('[data-character-report-body]')!;
    expect(dialog.className).toContain('max-h-[78%]');
    expect(dialog.className).not.toContain('dvh');
    expect(scrollBody.className).toContain('min-h-0');

    // Too-short submission is rejected locally
    act(() => {
      findButton(/提交人工审核/).click();
    });
    expect(document.body.textContent ?? '').toContain('请至少填写 5 个字的原因说明');
    expect(onSubmitReport).not.toHaveBeenCalled();

    // Attach 2 evidence screenshots
    const fileInput = document.body.querySelector('input[type="file"]') as HTMLInputElement;
    const f1 = new File(['a'], 'proof1.png', { type: 'image/png' });
    const f2 = new File(['b'], 'proof2.png', { type: 'image/png' });
    await act(async () => {
      Object.defineProperty(fileInput, 'files', {
        value: [f1, f2],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(prepareImage).toHaveBeenCalledTimes(2);
    expect(document.body.textContent ?? '').toContain('2 / 3');

    // Fill reason & submit
    const textarea = document.body.querySelector('textarea') as HTMLTextAreaElement;
    act(() => {
      setTextareaValue(
        textarea,
        '照搬了我 11 月发布的原创角色卡开场白前三段，请核实建卡时间下架。'
      );
    });

    await act(async () => {
      findButton(/提交人工审核/).click();
    });

    expect(onSubmitReport).toHaveBeenCalledOnce();
    const submittedPayload = onSubmitReport.mock.calls[0]![0];
    expect(submittedPayload).toMatchObject({
      reason: 'plagiarism',
      detail: '照搬了我 11 月发布的原创角色卡开场白前三段，请核实建卡时间下架。',
    });
    expect(submittedPayload.images).toHaveLength(2);
    expect(submittedPayload.report_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );

    // Switches to confirmation state and dismisses via 知道了
    expect(document.body.textContent ?? '').toContain('举报已提交人工审核');
    act(() => {
      findButton(/知道了/).click();
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps the same report_id across retries after a transient network error', async () => {
    const onSubmitReport = vi
      .fn()
      .mockRejectedValueOnce(new Error('network blip'))
      .mockResolvedValueOnce({ reported: true });

    mount(
      <CharacterReportDialog
        characterName="烬雪"
        onSubmitReport={onSubmitReport}
        onClose={() => undefined}
      />
    );

    const textarea = document.body.querySelector('textarea') as HTMLTextAreaElement;
    act(() => {
      setTextareaValue(textarea, '开场白和世界观设定完全抄袭我的原创卡。');
    });

    await act(async () => {
      findButton(/提交人工审核/).click();
    });
    expect(document.body.textContent ?? '').toContain('填写的内容已保留');

    await act(async () => {
      findButton(/提交人工审核/).click();
    });
    expect(onSubmitReport).toHaveBeenCalledTimes(2);
    expect(onSubmitReport.mock.calls[0]![0].report_id).toBe(
      onSubmitReport.mock.calls[1]![0].report_id
    );
    expect(document.body.textContent ?? '').toContain('举报已提交人工审核');
  });
});
