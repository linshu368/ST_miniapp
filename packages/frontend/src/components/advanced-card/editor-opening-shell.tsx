'use client';

import { ArrowLeft } from 'lucide-react';
import { CreatorModeTabs } from '@/components/creator-test/creator-mode-tabs';
import { CreationModeSwitch } from './creation-mode-switch';

/** 切换卡种的一瞬间：返回、编辑｜试聊、切换条留在原位，只有下面换内容，看起来就不跳。 */
export function EditorOpeningShell({ mode }: { mode: 'simple' | 'advanced' }) {
  return (
    <main
      role="status"
      aria-label="正在打开"
      className="pointer-events-none mx-auto w-full max-w-lg px-6 pt-[max(20px,env(safe-area-inset-top))] pc:max-w-[62rem]"
    >
      <div aria-hidden>
        <div className="relative flex min-h-11 items-center">
          <span className="-ml-2 grid size-11 place-items-center text-foreground">
            <ArrowLeft className="size-5" />
          </span>
          <CreatorModeTabs active="edit" className="absolute left-1/2 -translate-x-1/2" />
        </div>
        <div className="mt-3 pc:mx-auto pc:max-w-[26rem]">
          <CreationModeSwitch mode={mode} />
        </div>
      </div>
    </main>
  );
}
