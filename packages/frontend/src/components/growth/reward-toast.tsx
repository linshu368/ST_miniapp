'use client';

/** 顶部金色到账提示（进群送畅聊、简介奖励、拉新奖励共用）。 */
export function RewardToast({ message }: { message: string | null }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top)+4.5rem)] z-[60] -translate-x-1/2 whitespace-nowrap rounded-full border border-[#d9b48a]/45 bg-[#2b241f] px-[18px] py-2.5 text-sm font-semibold text-[#f0d3a8] shadow-[0_10px_30px_rgba(0,0,0,0.5)] transition-[opacity,transform] duration-300 ${
        message ? 'translate-y-0 opacity-100' : '-translate-y-3 opacity-0'
      }`}
    >
      {message ? `✦ ${message}` : null}
    </div>
  );
}
