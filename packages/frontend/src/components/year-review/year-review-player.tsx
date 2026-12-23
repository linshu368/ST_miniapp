'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { isTMA } from '@telegram-apps/sdk-react';
import { X } from 'lucide-react';
import type { YearReviewStats } from '@miniapp/shared';

import { suspendTelegramVerticalSwipes, useTelegramBackButton } from '@/lib/telegram';
import { useBackCloses } from '@/lib/use-back-closes';
import { YearReviewFilm } from '@/lib/year-review/film';
import { FILM_HEIGHT, FILM_WIDTH, STAR_PATH } from '@/lib/year-review/manifest';
import type { YearReviewMediaStore } from '@/lib/year-review/media-store';

import styles from './year-review-player.module.css';

/** 收尾的两个字和那颗星；形状由播放器按屏幕大小逐帧写。 */
function Ending() {
  return (
    <>
      <i data-end="backdrop" />
      <svg aria-hidden>
        <defs>
          <radialGradient id="yr-glow">
            <stop offset="0" stopColor="#ffd994" stopOpacity=".55" />
            <stop offset=".35" stopColor="#ffd994" stopOpacity=".16" />
            <stop offset="1" stopColor="#ffd994" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="yr-trail" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffd994" stopOpacity="0" />
            <stop offset="1" stopColor="#ffd994" stopOpacity=".8" />
          </linearGradient>
        </defs>
        <g data-end="word" />
        <rect data-end="trail" fill="url(#yr-trail)" opacity="0" />
        <circle data-end="ripple-1" r="0" />
        <circle data-end="ripple-2" r="0" />
        <g data-end="star">
          <circle data-end="glow" r="60" fill="url(#yr-glow)" />
          <path d={STAR_PATH} />
        </g>
      </svg>
    </>
  );
}

function ripple(event: MouseEvent, stage: HTMLElement): void {
  const box = stage.getBoundingClientRect();
  // 键盘触发时没有坐标，从画面中间荡开
  const fromKeyboard = event.detail === 0;
  const ring = document.createElement('i');
  ring.className = styles.ring ?? '';
  ring.style.left = `${fromKeyboard ? box.width / 2 : event.clientX - box.left}px`;
  ring.style.top = `${fromKeyboard ? box.height / 2 : event.clientY - box.top}px`;
  ring.onanimationend = () => ring.remove();
  stage.append(ring);
}

/** 年终回顾全屏播放。点画面往下走；✕、返回键、Esc 都能关。 */
export function YearReviewPlayer({
  store,
  stats,
  onEntered,
  onFinished,
  onClose,
}: {
  store: YearReviewMediaStore;
  stats: YearReviewStats;
  onEntered: () => void;
  onFinished: () => void;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);
  const film = useRef<YearReviewFilm | null>(null);
  const callbacks = useRef({ onEntered, onFinished });
  callbacks.current = { onEntered, onFinished };
  const inTelegram = isTMA();
  useTelegramBackButton(inTelegram ? onClose : null, 'dialog');
  // 画面出来后才压历史：开发模式会把组件挂载两次，一挂就压会被上一次的退历史关掉
  useBackCloses(!inTelegram && stage !== null, onClose, 'st-year-review');
  useEffect(() => suspendTelegramVerticalSwipes(), []);

  useEffect(() => {
    if (!stage) return;
    const part = <T extends HTMLElement>(name: string) =>
      stage.querySelector<T>(`[data-part="${name}"]`) as T;
    const player = new YearReviewFilm(
      {
        stage,
        canvas: part<HTMLCanvasElement>('canvas'),
        videos: part('videos'),
        captions: part('captions'),
        shade: part('shade'),
        ending: part('ending'),
      },
      store,
      stats,
      () => callbacks.current.onFinished()
    );
    film.current = player;
    player.load().catch(() => setFailed(true));
    const onVisible = () => player.setVisible(!document.hidden);
    const watcher = new ResizeObserver(([entry]) => {
      if (!entry) return;
      stage.style.setProperty('--u', `${entry.contentRect.width / 100}px`);
      stage.style.setProperty('--v', `${entry.contentRect.height / 100}px`);
      player.resize();
    });
    watcher.observe(stage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      watcher.disconnect();
      document.removeEventListener('visibilitychange', onVisible);
      player.close();
      film.current = null;
    };
  }, [stage, stats, store]);

  const tap = (event: MouseEvent) => {
    const player = film.current;
    if (!player || !stage) return;
    if (failed) {
      setFailed(false);
      player.load().catch(() => setFailed(true));
      return;
    }
    const onCover = stage.dataset.phase === 'cover';
    if (player.tap()) ripple(event, stage);
    else if (onCover && stage.dataset.phase !== 'cover') callbacks.current.onEntered();
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // 自动浮现时别把焦点框画出来；按 Tab 仍能走到画面和关闭
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
          }}
          className={styles.screen}
        >
          <DialogPrimitive.Title className="sr-only">2026 年终</DialogPrimitive.Title>
          <div ref={setStage} className={styles.stage} data-testid="year-review-stage">
            <div data-part="videos" className={styles.videos} aria-hidden />
            <canvas data-part="canvas" width={FILM_WIDTH} height={FILM_HEIGHT} aria-hidden />
            <div data-part="shade" className={styles.shade} />
            <div data-part="captions" className={styles.captions} aria-live="polite" />
            <div data-part="ending" className={styles.ending} role="img" aria-label="秘境">
              <Ending />
            </div>
            <div className={styles.next} aria-hidden>
              <svg viewBox="-10 -10 20 20">
                <path d={STAR_PATH} />
              </svg>
              <span>点一下，继续</span>
            </div>
            <p className={failed ? styles.retry : styles.enter} role={failed ? 'alert' : undefined}>
              {failed ? '没加载完，点一下重试' : '轻触进入'}
            </p>
            <button type="button" aria-label="继续" onClick={tap} className={styles.touch} />
            <button type="button" aria-label="关闭" onClick={onClose} className={styles.close}>
              <X aria-hidden />
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
