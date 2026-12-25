import type { SupabaseClient } from '@supabase/supabase-js';
import type { AdminEnvironment } from '../lib/environment';
import { AnnouncementsView } from './AnnouncementsView';
import { CharacterEliminationView } from './CharacterEliminationView';
import { FeedbackCampaignsView } from './FeedbackCampaignsView';

export function renderStandaloneAdminView(props: {
  view: string;
  client: SupabaseClient;
  environment: AdminEnvironment;
  canWrite: boolean;
}) {
  if (props.view === 'announcements') {
    return (
      <AnnouncementsView
        client={props.client}
        environment={props.environment}
        canWrite={props.canWrite}
      />
    );
  }
  if (props.view === 'feedback_campaigns') {
    return (
      <FeedbackCampaignsView
        client={props.client}
        environment={props.environment}
        canWrite={props.canWrite}
      />
    );
  }
  if (props.view === 'character_elimination') {
    return (
      <CharacterEliminationView
        client={props.client}
        environment={props.environment}
        canWrite={props.canWrite}
      />
    );
  }
  return null;
}
