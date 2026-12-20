import type { AuthSessionResponse } from "./api";

const retryDelayMs = 5_000;
const maximumRefreshLeadMs = 30_000;

export interface SessionBinding {
  isCurrent: () => boolean;
  rotate: (refreshToken?: string) => SessionBinding | null;
  end: () => { refreshToken?: string } | null;
}

// A rejected request belongs to one credential. Explicit sign-out and a
// confirmed account deletion belong to the entire login, across rotations.
export function createSessionTracker() {
  type Login = { generation: number; refreshToken?: string };
  let active: Login | null = null;

  function bind(login: Login, refreshToken?: string): SessionBinding {
    const generation = ++login.generation;
    login.refreshToken = refreshToken;
    const isCurrent = () => active === login && login.generation === generation;
    return {
      isCurrent,
      rotate: token => isCurrent() ? bind(login, token) : null,
      end() {
        if (active !== login) return null;
        active = null;
        return { refreshToken: login.refreshToken };
      }
    };
  }

  return function beginLogin(refreshToken?: string): SessionBinding {
    active = { generation: 0 };
    return bind(active, refreshToken);
  };
}

export function createSessionRefresh(
  session: AuthSessionResponse,
  receivedAt: number,
  requestRefresh: (refreshToken: string) => Promise<AuthSessionResponse>,
  isRejected: (error: unknown) => boolean,
  onRefresh: (session: AuthSessionResponse) => void,
  onExpire: () => void
) {
  const lifetimeMs = session.expiresIn * 1_000;
  const expiresAt = receivedAt + lifetimeMs;
  const leadMs = session.refreshToken ? Math.min(lifetimeMs / 2, maximumRefreshLeadMs) : 0;
  let nextCheckAt = expiresAt - leadMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let stopped = false;
  let refreshing = false;

  function clearTimer(): void {
    clearTimeout(timer);
    timer = undefined;
  }

  function stop(): void {
    stopped = true;
    clearTimer();
  }

  function schedule(): void {
    clearTimer();
    if (stopped || !active || refreshing || !Number.isFinite(nextCheckAt)) return;
    timer = setTimeout(() => void check(), Math.min(2_147_483_647, Math.max(0, nextCheckAt - Date.now())));
  }

  async function check(): Promise<void> {
    if (stopped || !active || refreshing) return;
    if (Date.now() < nextCheckAt) {
      schedule();
      return;
    }
    if (!session.refreshToken) {
      stop();
      onExpire();
      return;
    }

    refreshing = true;
    try {
      const updated = await requestRefresh(session.refreshToken);
      if (!stopped) {
        stop();
        // Only an explicit login may replace the member who owns the open
        // screens, queued commands and private media.
        if (updated.userId !== session.userId) onExpire();
        else onRefresh(updated);
      }
    } catch (error) {
      if (stopped) return;
      if (isRejected(error)) {
        stop();
        onExpire();
      } else {
        nextCheckAt = Date.now() + retryDelayMs;
      }
    } finally {
      refreshing = false;
      schedule();
    }
  }

  return {
    setActive(value: boolean): void {
      active = value;
      if (active) void check();
      else clearTimer();
    },
    stop
  };
}
