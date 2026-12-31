import {
  LOBBY_ROTATION_HEAD_SIZE,
  PublicLobbyHeadIdsSchema,
  parseLobbySort,
} from '@miniapp/shared';

import { proxyLobby } from './proxy';

export const revalidate = 0;
export const dynamic = 'force-dynamic';

/** 公共推荐首屏，以及大世界整区（MOD 选卡用）。大厅列表走 ./directory 和 ./cards。 */
export function GET(request: Request) {
  // Only forward allowlisted sort/selection values to the backend.
  return proxyLobby(request, (params) => {
    const sort = parseLobbySort(params.get('sort'));
    const limit =
      sort === 'recommended' && params.get('limit') === String(LOBBY_ROTATION_HEAD_SIZE)
        ? `&limit=${LOBBY_ROTATION_HEAD_SIZE}`
        : '';
    const format = params.get('format') === 'advanced' && !limit ? '&format=advanced' : '';
    let selection = '';
    if (params.has('ids')) {
      const ids = PublicLobbyHeadIdsSchema.safeParse(params.get('ids'));
      if (
        !ids.success ||
        !limit ||
        params.get('sort') !== 'recommended' ||
        params.getAll('ids').length !== 1 ||
        params.getAll('sort').length !== 1 ||
        params.getAll('limit').length !== 1
      )
        return null;
      selection = `&ids=${ids.data.join(',')}`;
    }
    return {
      path: `?sort=${sort}${limit}${format}${selection}`,
      cacheable: sort !== 'recommended',
    };
  });
}
