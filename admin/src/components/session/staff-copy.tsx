import { identity } from "@illamhelp/shared-types/messages/identity";
import { identityRecovery, readIdentity } from "@illamhelp/shared-types/messages/identityRecovery";
import { staff } from "@illamhelp/shared-types/messages/staff";
import { readStaff, staffRecovery } from "@illamhelp/shared-types/messages/staffRecovery";
import { Button, Card } from "@/components/ui/primitives";

export function readStaffCopy() {
  const shared = readIdentity(identity);
  const access = readStaff(staff);
  return shared && access ? { shared, access } : null;
}

export type StaffCopy = NonNullable<ReturnType<typeof readStaffCopy>>;
export type AccessIssue = "expired" | "unconfirmed" | "renewalError" | "tryLater" | "contactAdmin" | "verifyFailed" | "denied";

// Store a reason only. A stale response should never supply the displayed message.
export function accessFeedback(copy: StaffCopy, issue: AccessIssue): string {
  return issue === "expired" || issue === "unconfirmed" || issue === "renewalError"
    ? copy.shared[issue] : copy.access[issue];
}

export function StaffRecovery({ signOut }: { signOut?: () => void }) {
  const sharedMissing = !readIdentity(identity);
  const recovery = sharedMissing ? identityRecovery : staffRecovery;
  return (
    <Card className="stack" style={{ margin: "var(--spacing-xl)" }}>
      <h1>{recovery.title}</h1>
      <p className="muted-text" role="alert">{sharedMissing ? identityRecovery.webDetails : staffRecovery.details}</p>
      <div className="section-actions">
        <Button type="button" onClick={() => window.location.reload()}>{recovery.reload}</Button>
        {signOut && <Button type="button" variant="secondary" onClick={signOut}>{recovery.signOut}</Button>}
      </div>
    </Card>
  );
}
