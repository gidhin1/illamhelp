import { parseAnalyticsConsent, type AnalyticsConsentChoice } from "@illamhelp/shared-types";
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { restoreAnalyticsConsent, setAnalyticsConsent } from "./analytics";
import { readDevicePreference, writeDevicePreference } from "./device-preferences";

const key = "illamhelp.analyticsConsent";
const withdrawalKey = "illamhelp.analyticsWithdrawal";
const retryMessage = "Retry saving to keep analytics off on this device.";
const readError = "Couldn’t read your analytics choice. You can set it again below.";
// The native TypeScript build does not include browser DOM declarations.
type StorageChange = { key: string | null; storageArea: typeof globalThis.localStorage | null };
const browser = globalThis as typeof globalThis & {
  addEventListener(name: "storage", listener: (event: StorageChange) => void): void;
  removeEventListener(name: "storage", listener: (event: StorageChange) => void): void;
};
const defaultSnapshot = {
  choice: { analytics: "denied", ads: "denied", updatedAt: "" } as AnalyticsConsentChoice,
  ready: false,
  saving: false,
  recovery: null as "read" | "withdraw" | null,
  error: ""
};
let snapshot = defaultSnapshot;
let load: Promise<void> | undefined;
let readRevision = 0;
const subscribers = new Set<() => void>();

function publish(changes: Partial<typeof defaultSnapshot>): void {
  snapshot = { ...snapshot, ...changes };
  subscribers.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  subscribers.add(listener);
  if (Platform.OS !== "web") {
    load ??= loadNativePreference();
  } else if (subscribers.size === 1) {
    browser.addEventListener("storage", syncWebPreference);
    syncWebPreference();
  }
  return () => {
    subscribers.delete(listener);
    if (Platform.OS === "web" && !subscribers.size) {
      browser.removeEventListener("storage", syncWebPreference);
      restoreAnalyticsConsent(defaultSnapshot.choice);
    }
  };
}

function restoreChoice(choice: AnalyticsConsentChoice, error = ""): void {
  restoreAnalyticsConsent(choice);
  publish({ ready: true, choice, error, recovery: null });
}

function syncWebPreference(event?: StorageChange): void {
  if (event && event.key !== key && event.key !== null) return;
  if (snapshot.saving || snapshot.recovery) return;
  try {
    const storage = globalThis.localStorage;
    if (event?.storageArea && event.storageArea !== storage) return;
    // Events can arrive after a newer write. Use the current receipt but
    // retire pending callbacks even if another tab already granted again.
    restoreChoice(parseAnalyticsConsent(storage.getItem(key)));
  } catch {
    restoreChoice(defaultSnapshot.choice, readError);
  }
}

async function loadNativePreference(): Promise<void> {
  const revision = ++readRevision;
  // A failed withdrawal takes precedence over any older choice on disk.
  // An unreadable marker is never evidence that a grant is still valid.
  let marker: string | null;
  try {
    marker = await SecureStore.getItemAsync(withdrawalKey);
  } catch {
    if (revision !== readRevision) return;
    // Reading a locked or misconfigured Keychain is not a withdrawal request.
    restoreAnalyticsConsent(defaultSnapshot.choice);
    publish({ ready: true, recovery: "read", error: "We couldn’t check your saved choice. Try again when your device is unlocked." });
    return;
  }
  if (revision !== readRevision) return;
  if (marker !== null) {
    restoreAnalyticsConsent(defaultSnapshot.choice);
    publish({ ready: true, recovery: "withdraw", error: retryMessage });
    return;
  }
  try {
    const choice = parseAnalyticsConsent(await readDevicePreference(key));
    if (revision === readRevision) restoreChoice(choice);
  } catch {
    if (revision === readRevision) restoreChoice(defaultSnapshot.choice, readError);
  }
}

export async function retryAnalyticsRead(): Promise<void> {
  if (snapshot.recovery !== "read" || snapshot.saving) return;
  publish({ saving: true });
  const pending = loadNativePreference();
  const revision = readRevision;
  await pending;
  if (revision === readRevision) publish({ saving: false });
}

async function saveWithdrawal(choice: AnalyticsConsentChoice): Promise<void> {
  restoreAnalyticsConsent(choice);
  // After an explicit refusal, never offer to reload a previous grant.
  publish({ choice, recovery: snapshot.recovery ? "withdraw" : null });
  try {
    await writeDevicePreference(key, JSON.stringify(choice));
  } catch {
    try {
      await writeDevicePreference(key, null);
    } catch {
      // No account, timestamp or analytics payload goes in this marker.
      const marked = Platform.OS !== "web" && await SecureStore.setItemAsync(withdrawalKey, "denied")
        .then(() => true, () => false);
      publish({
        recovery: "withdraw",
        error: marked ? retryMessage : "Your choice may reset when you close the app. Retry saving now."
      });
      return;
    }
  }
  if (snapshot.recovery && Platform.OS !== "web") {
    try {
      await SecureStore.deleteItemAsync(withdrawalKey);
      // iOS can complete the delete call without actually removing the marker.
      if (await SecureStore.getItemAsync(withdrawalKey) !== null) {
        publish({ error: retryMessage });
        return;
      }
    } catch {
      publish({ error: retryMessage });
      return;
    }
  }
  publish({ recovery: null });
}

export async function saveAnalyticsPreference(enabled: boolean): Promise<void> {
  if (!snapshot.ready || (enabled && snapshot.recovery)) return;
  // A queued refusal wins even if the preceding tap started a Keychain read.
  if (snapshot.saving && (enabled || snapshot.recovery !== "read")) return;
  if (!enabled) readRevision++;
  publish({ saving: true, error: "" });
  const choice: AnalyticsConsentChoice = {
    analytics: enabled ? "granted" : "denied",
    ads: "denied",
    updatedAt: new Date().toISOString()
  };
  try {
    if (!enabled) {
      await saveWithdrawal(choice);
      return;
    }
    const receipt = JSON.stringify(choice);
    await writeDevicePreference(key, receipt);
    if (Platform.OS === "web") {
      // A write can finish after unmount or lose a race with another tab.
      if (!subscribers.size) return;
      const latest = globalThis.localStorage.getItem(key);
      if (latest !== receipt) {
        restoreChoice(parseAnalyticsConsent(latest));
        return;
      }
    }
    const saved = setAnalyticsConsent(choice);
    publish({ choice: saved });
  } catch {
    publish({ error: "Analytics are off. We couldn’t save your choice. Try again." });
  } finally {
    publish({ saving: false });
  }
}

export function useAnalyticsPreference(): typeof defaultSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => defaultSnapshot);
}
