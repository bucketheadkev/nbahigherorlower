/** Community Vote opener: the Game Guide can request it without prop drilling. */
export const OPEN_COMMUNITY_VOTE_EVENT = 'oneb:open-community-vote';

export function requestOpenCommunityVote(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_COMMUNITY_VOTE_EVENT));
}
