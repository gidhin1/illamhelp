// The same pair and invitation are returned when a command is replayed.
export function invitationReceipt(viewerId: string, targetId: string, status = "pending") {
  return {
    id: "c42954f3-67bf-4d1c-8fbe-045685e22800",
    invitationId: "84cbed75-e8b4-45d2-a60d-49f5930baa4f",
    userAId: targetId,
    userBId: viewerId,
    requestedByUserId: viewerId,
    status,
    requestedAt: "2026-12-22 15:00:21.38213+00",
    decidedAt: status === "pending" ? null : "2026-12-22 15:11:00+00"
  };
}
