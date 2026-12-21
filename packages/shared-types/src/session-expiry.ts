// The credential stays inside the request. A late unauthorized response may
// expire only the session that made the request, even across tabs or renewal.
export function createSessionExpiry() {
  type ReadValue = () => string | null;
  let active: { current: ReadValue; expire: () => void; loginId: ReadValue } | undefined;
  return {
    subscribe(current: ReadValue, expire: () => void, loginId: ReadValue) {
      const subscription = { current, expire, loginId };
      active = subscription;
      return () => {
        if (active === subscription) active = undefined;
      };
    },
    capture(expected: string) {
      // A fresh sign-in can return the same credential to the same user.
      // Keep the initiating login inside the closure alongside its token.
      const login = active?.loginId();
      return () => {
        if (active && active.loginId() === login && active.current() === expected) active.expire();
      };
    }
  };
}
