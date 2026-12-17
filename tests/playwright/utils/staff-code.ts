import { test } from "@playwright/test";
import { staffCode } from "../../../scripts/e2e-staff-otp.cjs";

// Keycloak rejects replay of a staff code. Sequential journeys in the same
// worker share one disposable authenticator, including after signing out.
const period = 30_000;
let lastWindow = -1;

export async function freshStaffCode(): Promise<string> {
  const now = Date.now();
  const window = Math.floor(now / period);
  const next = (window + 1) * period;
  if (lastWindow === window || next - now < 2_000) {
    const delay = next - now + 100;
    const info = test.info();
    if (info.timeout > 0) info.setTimeout(info.timeout + delay);
    await test.step("Wait for the next unused authenticator code", () =>
      new Promise<void>(resolve => setTimeout(resolve, delay)));
  }
  lastWindow = Math.floor(Date.now() / period);
  return staffCode();
}
