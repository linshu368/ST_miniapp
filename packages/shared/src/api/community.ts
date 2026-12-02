/** 官方 Telegram 社群入口与一次性入群奖励（免费畅聊，接在当前畅聊之后）契约。 */
export type CommunityClaimStatus = 'unclaimed' | 'existing_member' | 'rewarded' | 'ineligible';

export interface CommunityEntryData {
  enabled: boolean;
  title: string;
  description: string;
  /** 进群送几天免费畅聊 */
  reward_days: number;
  telegram_url: string;
  fallback_handle: string;
  claim_status: CommunityClaimStatus;
  rewarded_at: string | null;
}

export type VerifyCommunityMembershipStatus =
  | 'rewarded'
  | 'already_rewarded'
  | 'not_member'
  | 'pending'
  | 'ineligible'
  | 'disabled';

export interface VerifyCommunityMembershipData {
  status: VerifyCommunityMembershipStatus;
  reward_days: number;
  rewarded_at: string | null;
  /** 送的畅聊到什么时候；没发或旧的星尘奖励为 null */
  free_chat_ends_at: string | null;
}

export type CommunityGroupCheckinStatus = 'claimed' | 'already_claimed' | 'not_registered';

export interface CommunityGroupCheckinData {
  status: CommunityGroupCheckinStatus;
  reward_credits?: number;
  base_reward_credits?: number;
  vip_reward_credits?: number;
  next_claim_at?: string;
}
