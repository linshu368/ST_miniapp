'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  DeletePersonaData,
  GetCharacterMySettingsData,
  PutCharacterMySettingsRequest,
  SavePersonaData,
  SavePersonaRequest,
} from '@miniapp/shared';
import { apiClient } from './client';

export const characterPersonaKeys = {
  all: ['character-persona'] as const,
  write: ['character-persona', 'write'] as const,
  settings: (characterId: string) =>
    [...characterPersonaKeys.all, 'settings', characterId] as const,
};

/**
 * 某张角色卡上的补充设定、人设选择，以及用户的人设库。
 * 人设库是全局的，但选择按卡记，所以 key 带 characterId；人设增删后让所有卡的缓存失效。
 */
export function useCharacterMySettingsQuery(characterId: string, enabled = true) {
  return useQuery<GetCharacterMySettingsData>({
    queryKey: characterPersonaKeys.settings(characterId),
    enabled,
    queryFn: () =>
      apiClient<GetCharacterMySettingsData>(
        `/api/characters/${encodeURIComponent(characterId)}/my-settings`
      ),
    staleTime: 60_000,
  });
}

/** 部分更新：notes、persona、回复要求开关各自独立保存，服务端返回最新的完整状态。 */
export function usePutCharacterMySettingsMutation(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: characterPersonaKeys.write,
    mutationFn: (request: PutCharacterMySettingsRequest) =>
      apiClient<GetCharacterMySettingsData>(
        `/api/characters/${encodeURIComponent(characterId)}/my-settings`,
        { method: 'PUT', body: JSON.stringify(request) }
      ),
    onMutate: async (request) => {
      const key = characterPersonaKeys.settings(characterId);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<GetCharacterMySettingsData>(key);
      if (previous) {
        queryClient.setQueryData<GetCharacterMySettingsData>(key, {
          ...previous,
          ...(request.notes !== undefined ? { notes: request.notes } : {}),
          ...(request.persona !== undefined ? { persona: request.persona } : {}),
          ...(request.reply_guide_off !== undefined && previous.reply_guide
            ? { reply_guide: { ...previous.reply_guide, off: request.reply_guide_off } }
            : {}),
        });
      }
      return {
        previousNotes: request.notes !== undefined ? previous?.notes : undefined,
        previousPersona: request.persona !== undefined ? previous?.persona : undefined,
        previousReplyGuide:
          request.reply_guide_off !== undefined ? previous?.reply_guide : undefined,
      };
    },
    onError: (_error, request, context) => {
      queryClient.setQueryData<GetCharacterMySettingsData>(
        characterPersonaKeys.settings(characterId),
        (current) => {
          if (!current) return current;
          const rollbackNotes =
            request.notes !== undefined &&
            context?.previousNotes !== undefined &&
            current.notes === request.notes;
          const rollbackPersona =
            request.persona !== undefined &&
            context?.previousPersona !== undefined &&
            current.persona.mode === request.persona.mode &&
            current.persona.persona_id === request.persona.persona_id;
          const rollbackReplyGuide =
            request.reply_guide_off !== undefined &&
            context?.previousReplyGuide !== undefined &&
            current.reply_guide?.off === request.reply_guide_off;
          if (!rollbackNotes && !rollbackPersona && !rollbackReplyGuide) return current;
          return {
            ...current,
            ...(rollbackNotes ? { notes: context.previousNotes! } : {}),
            ...(rollbackPersona ? { persona: context.previousPersona! } : {}),
            ...(rollbackReplyGuide ? { reply_guide: context.previousReplyGuide! } : {}),
          };
        }
      );
    },
    onSuccess: (data) => {
      queryClient.setQueryData(characterPersonaKeys.settings(characterId), data);
    },
  });
}

/** 新建（不传 personaId）或保存已有人设。 */
export function useSavePersonaMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: characterPersonaKeys.write,
    mutationFn: ({ personaId, body }: { personaId?: string; body: SavePersonaRequest }) =>
      personaId
        ? apiClient<SavePersonaData>(`/api/personas/${encodeURIComponent(personaId)}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          })
        : apiClient<SavePersonaData>('/api/personas', {
            method: 'POST',
            body: JSON.stringify(body),
          }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: characterPersonaKeys.all }),
  });
}

export function useDeletePersonaMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: characterPersonaKeys.write,
    mutationFn: (personaId: string) =>
      apiClient<DeletePersonaData>(`/api/personas/${encodeURIComponent(personaId)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: characterPersonaKeys.all }),
  });
}

/** 只属于某张续章的人设「存进人设库」（人设库最多 50 个）。 */
export function usePromotePersonaMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: characterPersonaKeys.write,
    mutationFn: (personaId: string) =>
      apiClient<SavePersonaData>(`/api/personas/${encodeURIComponent(personaId)}/promote`, {
        method: 'POST',
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: characterPersonaKeys.all }),
  });
}
