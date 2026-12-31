'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

/** 等得比这久就换一句话，免得以为卡住了 */
const LONG_WAIT_SECONDS = 30;

/** 还没出正文时的这一行：转圈加计时，从发出去那一刻就有。大世界卡不开放思考，模型给了思考过程也不显示。 */
export function AdvancedWaiting({ turn }: { turn: string }) {
  // 底色可能是作者定的，字色跟着气泡走才看得清
  return (
    <div className="flex min-h-10 items-center gap-2 text-[12.5px] opacity-75">
      <span role="status" className="sr-only">
        正在回复
      </span>
      <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
      <WaitingClock turn={turn} />
    </div>
  );
}

/** 同一轮里从等待气泡换到回复气泡，不重新计时 */
const startedTurns = { turn: '', at: 0 };
function WaitingClock({ turn }: { turn: string }) {
  if (startedTurns.turn !== turn) Object.assign(startedTurns, { turn, at: Date.now() });
  const elapsed = () => Math.max(0, Math.floor((Date.now() - startedTurns.at) / 1000));
  const [seconds, setSeconds] = useState(elapsed);
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(elapsed()), 1000);
    return () => window.clearInterval(timer);
  });
  return (
    <span>
      {seconds < LONG_WAIT_SECONDS ? '正在回复' : '内容较多，还在写'}
      <span className="tabular-nums"> · {seconds} 秒</span>
    </span>
  );
}
