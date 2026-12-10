export interface EdgeStepper {
  dir: () => number;
  stop: () => void;
  start: (
    dir: number,
    distance: number,
    step: (dir: number) => boolean,
    done: (moved: boolean) => void,
    stuck: () => void
  ) => void;
}

/**
 * 拖出标记两头：手指按住不动也继续翻，离得越远翻得越快（每秒 6～40 轮）。
 * step 翻一格并返回是否翻动；翻不动（到头）就停下并交回 stuck 重新判定手指位置。
 */
export function createEdgeStepper(active: () => boolean): EdgeStepper {
  let dir = 0;
  let distance = 0;
  let raf = 0;
  let last = 0;
  let acc = 0;
  let step: (dir: number) => boolean = () => false;
  let done: (moved: boolean) => void = () => {};
  let stuck: () => void = () => {};

  function stop() {
    dir = 0;
    if (raf) window.cancelAnimationFrame(raf);
    raf = 0;
  }

  function tick(now: number) {
    raf = 0;
    if (!active() || !dir) return;
    acc += ((now - last) / 1000) * (6 + 34 * Math.min(1, distance / 56));
    last = now;
    let moved = false;
    let blocked = false;
    while (acc >= 1 && !blocked) {
      acc -= 1;
      if (step(dir)) moved = true;
      else blocked = true;
    }
    done(moved);
    if (blocked) {
      stop();
      stuck();
      return;
    }
    raf = window.requestAnimationFrame(tick);
  }

  return {
    dir: () => dir,
    stop,
    start(nextDir, nextDistance, nextStep, nextDone, nextStuck) {
      dir = nextDir;
      distance = nextDistance;
      step = nextStep;
      done = nextDone;
      stuck = nextStuck;
      if (raf) return;
      last = performance.now();
      acc = 0.6;
      raf = window.requestAnimationFrame(tick);
    },
  };
}
