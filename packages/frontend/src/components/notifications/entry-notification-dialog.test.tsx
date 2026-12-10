// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotificationItem } from '@miniapp/shared';

import { EntryNotificationDialog } from './entry-notification-dialog';

function makeNotice(id: string, overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id,
    scope: 'official',
    category: 'announcement',
    title: `标题 ${id}`,
    body: `正文内容 ${id}`,
    published_at: '2026-12-10T10:00:00.000Z',
    created_at: '2026-12-10T10:00:00.000Z',
    is_read: false,
    ...overrides,
  };
}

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

describe('EntryNotificationDialog', () => {
  it('renders up to 3 unread items directly, folds history by default, and enforces vh/min-h-0 viewport bounds without dvh', () => {
    const onDismiss = vi.fn();
    const onViewAll = vi.fn();
    const onReadHistoryItem = vi.fn();

    const longBody = `${'这是一段很长的版本更新公告正文内容。'.repeat(12)}\n第二段说明\n第三段说明\n第四段说明`;
    const unread = [
      makeNotice('u1', { scope: 'personal', category: 'interaction', title: '心愿有新回应' }),
      makeNotice('u2', {
        scope: 'official',
        category: 'announcement',
        title: '1204 版本更新来啦',
        body: longBody,
      }),
      makeNotice('u3', { scope: 'personal', category: 'system', title: 'VIP 即将到期' }),
    ];
    const history = [
      makeNotice('h1', { title: '往期未读活动', is_read: false, category: 'activity' }),
      makeNotice('h2', { title: '往期已读公告', is_read: true }),
    ];

    mount(
      <EntryNotificationDialog
        unread={unread}
        history={history}
        onDismiss={onDismiss}
        onViewAll={onViewAll}
        onReadHistoryItem={onReadHistoryItem}
      />
    );

    // Regression: dialog and scroll body must use WebView-universal %/rem + min-h-0 (never dvh)
    const dialog = document.body.querySelector('[data-entry-notification-dialog]')!;
    const scrollBody = document.body.querySelector('[data-entry-notification-body]')!;
    expect(dialog.className).toContain('max-h-[78%]');
    expect(dialog.className).not.toContain('dvh');
    expect(scrollBody.className).toContain('min-h-0');
    expect(scrollBody.className).toContain('max-h-60');

    const text = document.body.textContent ?? '';
    expect(text).toContain('心愿有新回应');
    expect(text).toContain('正文内容 u1');
    expect(text).toContain('1204 版本更新来啦');
    expect(text).toContain('VIP 即将到期');

    // Long unread card clamps to 3 lines by default and toggles expand/collapse
    act(() => {
      findButton(/展开全文/).click();
    });
    expect(findButton(/收起/)).toBeTruthy();

    // History is folded by default
    expect(document.body.textContent ?? '').not.toContain('往期未读活动');
    act(() => {
      findButton(/往期公告与通知（2）/).click();
    });
    expect(document.body.textContent ?? '').toContain('往期未读活动');
    expect(document.body.textContent ?? '').toContain('往期已读公告');

    // Clicking an unread history item expands its body and marks it read
    act(() => {
      findButton(/往期未读活动/).click();
    });
    expect(document.body.textContent ?? '').toContain('正文内容 h1');
    expect(onReadHistoryItem).toHaveBeenCalledWith(history[0]);

    // Single confirm button in footer
    act(() => {
      findButton('知道了').click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('supports single unread hero layout and top-right close button', () => {
    const onDismiss = vi.fn();
    mount(
      <EntryNotificationDialog
        unread={[makeNotice('solo', { title: '单独最新公告', body: '单独正文' })]}
        history={[]}
        onDismiss={onDismiss}
        onViewAll={vi.fn()}
        onReadHistoryItem={vi.fn()}
      />
    );

    const text = document.body.textContent ?? '';
    expect(text).toContain('单独最新公告');
    expect(text).toContain('单独正文');
    expect(text).not.toContain('往期公告与通知');

    act(() => {
      findButton('关闭').click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
