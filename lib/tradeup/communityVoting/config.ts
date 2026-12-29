/** Community Vote is on by default. Kill-switch: NEXT_PUBLIC_COMMUNITY_VOTING=0 */
export const COMMUNITY_VOTING_ENABLED = process.env.NEXT_PUBLIC_COMMUNITY_VOTING !== '0';
