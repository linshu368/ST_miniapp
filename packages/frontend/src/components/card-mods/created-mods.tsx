'use client';

import { useCardModLibraryQuery } from '@/lib/api/card-mods';
import { Loaded, ModCards, Nothing } from './mod-lists';
import { CREATED_CARD_MODS_PATH } from './paths';
import { useModDesk } from './use-mod-desk';

/** 创作页「我的创作」里自己做的 MOD：只管编辑和删除，启用去对话页或市场。 */
export function CreatedMods() {
  const query = useCardModLibraryQuery();
  const desk = useModDesk({ chat: null, cardTitle: '', from: CREATED_CARD_MODS_PATH });
  return (
    <div aria-label="自己做的 MOD">
      <Loaded query={query}>
        {({ items }) => {
          const mine = items.filter((item) => item.mine);
          if (!mine.length) return <Nothing>还没有 MOD</Nothing>;
          return <ModCards items={mine} desk={desk} canUse={false} />;
        }}
      </Loaded>
      {desk.sheets}
    </div>
  );
}
