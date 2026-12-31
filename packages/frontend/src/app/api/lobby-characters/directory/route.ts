import { isCacheableLobbyDirectory, LobbyDirectoryQuerySchema } from '@miniapp/shared';

import { proxyLobby } from '../proxy';

export const revalidate = 0;
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return proxyLobby(request, (params) => {
    const query = LobbyDirectoryQuerySchema.safeParse(Object.fromEntries(params));
    if (!query.success) return null;
    const upstream = new URLSearchParams(
      Object.entries(query.data).map(([key, value]) => [key, String(value)])
    );
    return { path: `/directory?${upstream}`, cacheable: isCacheableLobbyDirectory(query.data) };
  });
}
