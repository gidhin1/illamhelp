interface MemberIdentity {
  userId: string;
  publicUserId: string;
}

interface DirectGrant extends MemberIdentity {
  accessToken: string;
  refreshToken?: string;
}

export function isSessionValue(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

// The API types describe successful replies. Reject incomplete wire data before
// sending an access token or associating any local state with the new account.
export function validDirectGrant(grant: DirectGrant | null | undefined): boolean {
  return isSessionValue(grant?.userId) && isSessionValue(grant.publicUserId)
    && isSessionValue(grant.accessToken) && (grant.refreshToken == null || isSessionValue(grant.refreshToken));
}

export function confirmedMember(
  me: (MemberIdentity & { tokenSubject: string }) | null | undefined,
  expectedId?: string,
  expectedPublicId?: string
): boolean {
  return isSessionValue(me?.userId) && isSessionValue(me.publicUserId) && me.tokenSubject === me.userId
    && (expectedId === undefined || me.userId === expectedId)
    && (expectedPublicId === undefined || me.publicUserId === expectedPublicId);
}
