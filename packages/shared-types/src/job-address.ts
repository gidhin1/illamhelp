import type { JobDto } from "./index";
import { memberCommands } from "./member-commands";
import { statusOf } from "./ui-errors";

export type JobAddressChoice = { applicationId: string; shared: boolean; revision: string };
export type JobAddress = JobAddressChoice & { id: string; address: string | null; canShare: boolean };

type AddressState = { busy?: boolean; record?: JobAddress; failed?: boolean };
type AddressTransport = {
  read: (signal: AbortSignal) => Promise<JobAddress>;
  write: (choice: JobAddressChoice) => Promise<JobAddress>;
};

// Hiding the panel cancels display, not a dispatched decision. A new panel
// waits only for completion, never for a cached address or a write receipt.
const pendingWrites = new Map<string, Promise<void>>();
function beginWrite(key: string) {
  let finish!: () => void;
  pendingWrites.set(key, new Promise<void>(resolve => { finish = resolve; }));
  return () => {
    pendingWrites.delete(key);
    finish();
  };
}

// A receipt for a previous assignment must never replace the current decision.
export function checkedAddressReceipt(id: string, choice: JobAddressChoice, result: JobAddress) {
  if (result?.id !== id || result.applicationId !== choice.applicationId ||
      result.shared !== choice.shared || typeof result.revision !== "string" ||
      !result.revision || result.revision === choice.revision) throw new Error();
  return result;
}

// One short-lived review per open job and signed-in member. No shared cache.
export function jobAddressReview(job: JobDto, viewer: string, transport: AddressTransport) {
  const owner = job.seekerUserId === viewer;
  const applicationId = job.acceptedApplicationId;
  const login = memberCommands.loginGeneration;
  const key = JSON.stringify([login, job.id, applicationId]);
  const available = !!viewer && !!applicationId && !!job.assignedProviderUserId &&
    (job.status === "accepted" || job.status === "in_progress") &&
    (owner || (job.assignedProviderUserId === viewer && !job.bookingPaused));
  let state: AddressState = {};
  let pending: AbortController | undefined;
  const listeners = new Set<() => void>();
  function publish(next: AddressState) {
    state = next;
    for (const notify of listeners) notify();
  }
  function close() {
    pending?.abort();
    pending = undefined;
    publish({});
  }
  function canUpdate(record: JobAddress) {
    return owner && (record.shared || (record.canShare && !job.bookingPaused));
  }
  async function run(change: boolean) {
    if (!available || !applicationId || pending || login !== memberCommands.loginGeneration) return;
    const choice = change && state.record && canUpdate(state.record)
      ? { applicationId, shared: !state.record.shared, revision: state.record.revision } : null;
    if (change && !choice) return;
    if (choice && pendingWrites.has(key)) {
      close();
      return "changed";
    }
    const finish = choice ? beginWrite(key) : undefined;
    const request = new AbortController();
    pending = request;
    try {
      publish({ busy: true });
      while (!choice && pendingWrites.has(key)) {
        await pendingWrites.get(key);
        if (request.signal.aborted || login !== memberCommands.loginGeneration) return;
      }
      const result = choice ? await transport.write(choice) : await transport.read(request.signal);
      if (request.signal.aborted || login !== memberCommands.loginGeneration) return;
      if (result?.id !== job.id || result.applicationId !== applicationId) {
        publish({});
        return "changed";
      }
      if (typeof result.shared !== "boolean" || typeof result.canShare !== "boolean" ||
          typeof result.revision !== "string" || !result.revision ||
          (!owner && result.canShare) ||
          (owner && result.address !== job.locationText) ||
          (owner || result.shared
            ? typeof result.address !== "string" || !result.address.trim()
            : result.address !== null)) throw new Error();
      publish({ record: result });
    } catch (error) {
      if (request.signal.aborted || login !== memberCommands.loginGeneration) return;
      const status = statusOf(error);
      publish({ failed: true });
      if (status === 401) return "expired";
      if (status === 403 || status === 404 || status === 409) return "changed";
    } finally {
      finish?.();
      if (pending === request) {
        pending = undefined;
        if (login !== memberCommands.loginGeneration) publish({});
      }
    }
  }
  return {
    available, owner, close, canUpdate,
    read: () => run(false), update: () => run(true),
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    snapshot: () => state
  };
}
