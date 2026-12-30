import type { PlazaFeedItem } from '@miniapp/shared';
export type Placement = { id: string; column: number };

export const PLAZA_GAP = 12;
/** 手机和平板一直两列；电脑宽屏上每列约 240 宽，最多五列。 */
export function plazaColumns(width: number): number {
  return width < 800 ? 2 : Math.min(5, Math.floor((width + PLAZA_GAP) / 240));
}

/** Existing assignments survive appends, cache updates and container width changes. */
export function placePlazaItems(
  items: readonly PlazaFeedItem[],
  width: number,
  previous: Placement[],
  count = 2
) {
  const valid = previous.every(
    (entry, index) => items[index]?.id === entry.id && entry.column < count
  );
  const placements = valid ? previous.slice(0, items.length) : [];
  const heights = Array.from({ length: count }, () => 0);
  const columns: Array<Array<{ work: PlazaFeedItem; index: number }>> = heights.map(() => []);
  items.forEach((work, index) => {
    const column = placements[index]?.column ?? heights.indexOf(Math.min(...heights));
    placements[index] = { id: work.id, column };
    columns[column]!.push({ work, index });
    // Card controls are overlays; only the reserved ratio and the gap affect flow height.
    heights[column]! +=
      width * (work.width > 0 && work.height > 0 ? work.height / work.width : 1.5) + PLAZA_GAP;
  });
  return { placements, columns };
}
