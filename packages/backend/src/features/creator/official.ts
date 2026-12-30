/**
 * 官方发布的大世界卡在库里也要有归属，统一归这个系统用户（20261230_advanced_card_purchase_batch.sql 建）。
 * 它没有登录方式，也不是作者：凡是把归属人当作者用的地方，都要先排除它。
 */
const OFFICIAL_CREATOR_ID = 'c0f1c1a1-1230-4000-8000-000000000000';

export const officialCreatorId = (): string => OFFICIAL_CREATOR_ID;
export const isOfficialCreator = (userId: string | null | undefined): boolean =>
  userId === OFFICIAL_CREATOR_ID;
