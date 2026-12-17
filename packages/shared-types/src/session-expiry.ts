// The credential stays inside the request. A late unauthorized response may
// expire only the session that made the request, even across tabs or renewal.
export function createSessionExpiry() {
  let active: { current: () => string | null; expire: () => void } | undefined;
  return {
    subscribe(current: () => string | null, expire: () => void) {
      const subscription = { current, expire };
      active = subscription;
      return () => {
        if (active === subscription) active = undefined;
      };
    },
    capture(expected: string) {
      return () => {
        if (active && active.current() === expected) active.expire();
      };
    }
  };
}
