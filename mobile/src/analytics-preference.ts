import { parseAnalyticsConsent, type AnalyticsConsentChoice } from "@illamhelp/shared-types";
import * as SecureStore from "expo-secure-store";
import { useEffect, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { restoreAnalyticsConsent, setAnalyticsConsent } from "./analytics";
import { readDevicePreference, writeDevicePreference } from "./device-preferences";

const key = "illamhelp.analyticsConsent";
const withdrawalKey = "illamhelp.analyticsWithdrawal";
const retryMessage = "Retry saving to keep analytics off on this device.";
const defaultSnapshot = {
  choice: { analytics: "denied", ads: "denied", updatedAt: "" } as AnalyticsConsentChoice,
  ready: false,
  saving: false,
  retryWithdrawal: false,
  error: ""
};
let snapshot = defaultSnapshot;
let load: Promise<void> | undefined;
const subscribers = new Set<() => void>();

function publish(changes: Partial<typeof defaultSnapshot>): void {
  snapshot = { ...snapshot, ...changes };
  subscribers.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}

async function loadPreference(): Promise<void> {
  if (Platform.OS !== "web") {
    // A failed withdrawal takes precedence over any older choice on disk.
    // An unreadable marker is never evidence that a grant is still valid.
    const canRestore = await SecureStore.getItemAsync(withdrawalKey).then(value => value === null, () => false);
    if (!canRestore) {
      restoreAnalyticsConsent(defaultSnapshot.choice);
      publish({ ready: true, retryWithdrawal: true, error: retryMessage });
      return;
    }
  }
  try {
    const choice = parseAnalyticsConsent(await readDevicePreference(key));
    restoreAnalyticsConsent(choice);
    publish({ ready: true, choice });
  } catch {
    restoreAnalyticsConsent(defaultSnapshot.choice);
    publish({ ready: true, error: "Couldn’t read your analytics choice. You can set it again below." });
  }
}

function initialize(): Promise<void> {
  load ??= loadPreference();
  return load;
}

async function saveWithdrawal(choice: AnalyticsConsentChoice): Promise<void> {
  restoreAnalyticsConsent(choice);
  publish({ choice });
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
        retryWithdrawal: true,
        error: marked ? retryMessage : "Your choice may reset when you close the app. Retry saving now."
      });
      return;
    }
  }
  if (snapshot.retryWithdrawal && Platform.OS !== "web") {
    try {
      await SecureStore.deleteItemAsync(withdrawalKey);
    } catch {
      publish({ error: retryMessage });
      return;
    }
  }
  publish({ retryWithdrawal: false });
}

export async function saveAnalyticsPreference(enabled: boolean): Promise<void> {
  if (!snapshot.ready || snapshot.saving || (enabled && snapshot.retryWithdrawal)) return;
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
    await writeDevicePreference(key, JSON.stringify(choice));
    const saved = setAnalyticsConsent(choice);
    publish({ choice: saved });
  } catch {
    publish({ error: "Analytics are off. We couldn’t save your choice. Try again." });
  } finally {
    publish({ saving: false });
  }
}

export function useAnalyticsPreference(): typeof defaultSnapshot {
  useEffect(() => { void initialize(); }, []);
  return useSyncExternalStore(subscribe, () => snapshot, () => defaultSnapshot);
}
