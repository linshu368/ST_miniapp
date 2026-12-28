import {
  emptyAdvancedCardContent,
  type AdvancedCard,
  type AdvancedCardContent,
} from '@miniapp/shared';
import { ApiClientError } from '@/lib/api/client';

/** 停手多久后自动存 */
export const EDITOR_SAVE_DELAY_MS = 1_500;

export type EditorStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
export interface EditorState {
  content: AdvancedCardContent;
  /** 还没在服务端建出来时是 null */
  card: AdvancedCard | null;
  status: EditorStatus;
  error: string;
}
export interface EditorApi {
  create: (id: string) => Promise<{ card: AdvancedCard }>;
  save: (
    id: string,
    revision: number,
    content: AdvancedCardContent
  ) => Promise<{ card: AdvancedCard }>;
  fetch: (id: string) => Promise<{ card: AdvancedCard }>;
}

/**
 * 编辑页的内容与保存。内容始终是完整的一份，每次只替换改到的部分，界面上没有的字段原样存回去。
 * 一次只有一个保存请求；存完只采用新的修订号，不覆盖正在输入的内容。
 */
export class AdvancedEditorSession {
  private state: EditorState;
  private saved: AdvancedCardContent;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<boolean> | null = null;
  private listeners = new Set<() => void>();

  constructor(
    readonly id: string,
    initial: AdvancedCard | null,
    private readonly api: EditorApi,
    private autoSave: boolean,
    private readonly onSaved: (card: AdvancedCard) => void
  ) {
    const content = initial?.content ?? emptyAdvancedCardContent();
    this.saved = content;
    this.state = { content, card: initial, status: initial ? 'saved' : 'idle', error: '' };
  }

  readonly getState = (): EditorState => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(patch: Partial<EditorState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  get dirty(): boolean {
    return this.state.content !== this.saved;
  }

  readonly update = (recipe: (content: AdvancedCardContent) => AdvancedCardContent): void => {
    const content = recipe(this.state.content);
    if (content === this.state.content) return;
    const { status } = this.state;
    this.set({ content, status: status === 'conflict' || status === 'saving' ? status : 'dirty' });
    this.schedule();
  };

  setAutoSave(on: boolean): void {
    this.autoSave = on;
    if (on && this.dirty) this.schedule();
    else clearTimeout(this.timer);
  }

  /** 冲突要先由作者决定留哪一份，这之前不自动存。 */
  private get canAutoSave(): boolean {
    return this.autoSave && this.dirty && this.state.status !== 'conflict';
  }

  private schedule(): void {
    clearTimeout(this.timer);
    if (!this.autoSave) return;
    this.timer = setTimeout(() => void this.saveNow(), EDITOR_SAVE_DELAY_MS);
  }

  /** 自动存一次。正在存就等它存完，之后还有没存的再排一次。 */
  readonly saveNow = async (): Promise<void> => {
    clearTimeout(this.timer);
    if (this.running && !(await this.running)) return;
    if (this.canAutoSave && (await this.saveOnce()) && this.canAutoSave) this.schedule();
  };

  /** 存到没有未保存的改动为止；还没建过的卡也会建出来。返回是否全部存好。 */
  readonly flush = async (): Promise<boolean> => {
    clearTimeout(this.timer);
    while (this.running) await this.running;
    while (this.dirty || !this.state.card) if (!(await this.saveOnce())) return false;
    return true;
  };

  private saveOnce(): Promise<boolean> {
    this.running ??= this.send().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async send(): Promise<boolean> {
    const sent = this.state.content;
    this.set({ status: 'saving' });
    try {
      // 新建的卡到第一次要存时才建，点进来看看不会多出一张空草稿
      const base = this.state.card ?? (await this.api.create(this.id)).card;
      if (!this.state.card) this.set({ card: base });
      const card =
        sent === this.saved ? base : (await this.api.save(this.id, base.revision, sent)).card;
      this.saved = sent;
      this.set({ card, error: '', status: this.dirty ? 'dirty' : 'saved' });
      this.onSaved(card);
      return true;
    } catch (cause) {
      const conflict = cause instanceof ApiClientError && cause.code === 'CONFLICT';
      this.set({
        status: conflict ? 'conflict' : 'error',
        error: cause instanceof Error ? cause.message : '没保存上，请重试',
      });
      return false;
    }
  }

  /** 整份换成服务端的内容。 */
  readonly adopt = (card: AdvancedCard): void => {
    this.saved = card.content;
    this.set({ card, content: card.content, status: 'saved', error: '' });
  };

  /** 后台重新读到的卡：比手上的新、而且这里没有改动时才换上。 */
  readonly offer = (card: AdvancedCard): void => {
    if (this.running || this.dirty || card.revision <= (this.state.card?.revision ?? 0)) return;
    this.adopt(card);
  };

  /** 发布、改可见性之后内容没变，只换修订号和状态。 */
  readonly acceptCard = (card: AdvancedCard): void => this.set({ card });

  /** 冲突：保留这里的内容，以最新修订号重新保存。 */
  readonly keepMine = async (): Promise<boolean> => {
    const { card } = await this.api.fetch(this.id);
    this.saved = card.content;
    this.set({ card, status: 'dirty' });
    return this.flush();
  };
  readonly useLatest = async (): Promise<void> => this.adopt((await this.api.fetch(this.id)).card);
}
