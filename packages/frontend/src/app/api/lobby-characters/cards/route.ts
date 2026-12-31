import { LobbyCardIdsSchema } from '@miniapp/shared';

import { proxyLobby } from '../proxy';

export const revalidate = 0;
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return proxyLobby(request, (params) => {
    const ids = LobbyCardIdsSchema.safeParse(params.get('ids'));
    return ids.success ? { path: `/cards?ids=${ids.data.join(',')}`, cacheable: true } : null;
  });
}
