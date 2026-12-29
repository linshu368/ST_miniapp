'use client';

import { useEffect, useRef, useState } from 'react';
import { advancedRuleSteps, type AdvancedRuleStep, type AdvancedTextRule } from '@miniapp/shared';
import { createLogger } from '@/lib/logger';
import type { DisplayRuleRequest, DisplayRuleResponse } from './display-rules.worker';

const log = createLogger('advanced-chat');

/** 单条消息的时限。老手机第一次启动 Worker 就要几百毫秒，不能卡得和服务端一样紧。 */
const TIMEOUT_MS = 2_000;

/** 从原文到玩家看到的要做哪几步替换。surface 选 prompt 是编辑页的测试台用。 */
export const displayRuleSteps = (
  rules: AdvancedTextRule[],
  subject: 'user' | 'ai',
  surface: 'display' | 'prompt' = 'display'
): AdvancedRuleStep[] => [
  ...advancedRuleSteps(rules, subject, 'persist'),
  ...advancedRuleSteps(rules, subject, surface),
];

interface Job extends DisplayRuleRequest {
  key: string;
  done: (text: string) => void;
}

/**
 * 一段对话一个执行器，没有规则就不会启动 Worker。一次只交一条：
 * 某条卡死时只终止它，后面的换新 Worker 接着跑；卡死的那条显示原文。
 */
export class DisplayRuleRunner {
  private worker: Worker | null = null;
  private queue: Job[] = [];
  private current: { job: Job; timer: number } | null = null;
  private nextId = 0;

  /** 同一个 key 还没轮到的旧任务直接作废：边写边显示时只有最新的内容有用。 */
  run(key: string, text: string, steps: AdvancedRuleStep[], done: (text: string) => void): void {
    const job = { id: (this.nextId += 1), key, text, steps, done };
    const waiting = this.queue.findIndex((item) => item.key === key);
    if (waiting >= 0) this.queue[waiting] = job;
    else this.queue.push(job);
    this.next();
  }

  close(): void {
    if (this.current) window.clearTimeout(this.current.timer);
    this.current = null;
    this.queue = [];
    this.stopWorker();
  }

  private stopWorker(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  private finish(id: number, text: string): void {
    if (this.current?.job.id !== id) return;
    const { job, timer } = this.current;
    window.clearTimeout(timer);
    this.current = null;
    job.done(text);
    this.next();
  }

  private next(): void {
    if (this.current) return;
    const job = this.queue.shift();
    if (!job) return;
    const giveUp = (reason: string) => {
      if (this.current?.job !== job) return;
      this.stopWorker();
      log.warn('display rule skipped', { reason, chars: job.text.length, steps: job.steps.length });
      this.finish(job.id, job.text);
    };
    this.current = { job, timer: window.setTimeout(() => giveUp('timeout'), TIMEOUT_MS) };
    try {
      this.worker ??= new Worker(new URL('./display-rules.worker.ts', import.meta.url), {
        // 编译后的文件带 `export {}`，网页版按普通脚本加载会报错，规则就都不生效
        type: 'module',
      });
    } catch {
      giveUp('unsupported');
      return;
    }
    this.worker.onmessage = ({ data }: MessageEvent<DisplayRuleResponse>) =>
      this.finish(data.id, data.text);
    this.worker.onerror = () => giveUp('error');
    this.worker.postMessage({ id: job.id, text: job.text, steps: job.steps });
  }
}

/** 套用显示规则后的文字；第一次还没算好时是 null，之后先留着上一次的结果，不闪原文。 */
export function useDisplayText(
  key: string,
  text: string,
  steps: AdvancedRuleStep[],
  runner: DisplayRuleRunner
): string | null {
  const [shown, setShown] = useState<{ source: string; text: string } | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const idle = !steps.length || !text;
  useEffect(() => {
    if (idle) return;
    runner.run(key, text, steps, (result) => {
      if (mounted.current) setShown({ source: text, text: result });
    });
  }, [idle, key, text, steps, runner]);
  return idle ? text : (shown?.text ?? null);
}
