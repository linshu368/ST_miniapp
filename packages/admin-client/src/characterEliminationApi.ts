import type { SupabaseClient } from '@supabase/supabase-js';

export interface CharacterEliminationCandidate {
  character_id: string;
  character_name: string;
  is_ugc: boolean;
  planned_action: 'ugc_to_private_and_notify' | 'official_archive_delete';
  n_c: number;
  n_eff: number;
  exposure_n_eff: number;
  score: number;
  score_sd: number;
  attraction_score: number;
  depth_score: number;
  value_score: number;
  below_median_prob: number;
  current_week_low: boolean;
  prev_week_low: boolean;
  has_new_evidence: boolean;
  is_elimination_candidate: boolean;
  is_unattended: boolean;
  anchor_version: string | null;
  computed_at: string;
  content_score?: number;
  elimination_channel?: 'fast' | 'slow' | 'watch' | null;
}

export interface EliminationCustomNotification {
  title?: string;
  body: string;
}

export type EliminationNotificationsMap = Record<string, EliminationCustomNotification>;

export interface EliminatedCharacterItem {
  id: string;
  name: string;
  kind: 'ugc' | 'official';
  outcome: 'privatized_and_notified' | 'privatized_no_owner' | 'already_private' | 'deleted';
  notified_user_id: string | null;
  custom_notification?: boolean;
}

export interface EliminateCharactersResult {
  layout_version: number;
  listing_changed: boolean;
  items: EliminatedCharacterItem[];
}

export async function listCharacterEliminationCandidates(
  client: SupabaseClient,
  limit = 20
): Promise<CharacterEliminationCandidate[]> {
  const { data, error } = await client
    .schema('admin')
    .rpc('list_character_elimination_candidates', { p_limit: limit });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as CharacterEliminationCandidate[]) : [];
}

export async function eliminateCharacters(
  client: SupabaseClient,
  characterIds: string[],
  notifications?: EliminationNotificationsMap
): Promise<EliminateCharactersResult> {
  const params: {
    p_character_ids: string[];
    p_notifications?: EliminationNotificationsMap;
  } = { p_character_ids: characterIds };
  if (notifications && Object.keys(notifications).length > 0) {
    params.p_notifications = notifications;
  }
  const { data, error } = await client.schema('admin').rpc('eliminate_characters', params);
  if (error) throw new Error(error.message);
  if (!data || typeof data !== 'object') {
    throw new Error('淘汰返回为空');
  }
  return data as EliminateCharactersResult;
}
