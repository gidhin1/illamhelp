import type { JSX } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { AppState, Keyboard, Modal, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { buildProfileEdit, parseServiceCategories, serviceFormatError, profileContactLabels, profileEditCount } from "@illamhelp/shared-types";

import { getMyProfile, type ProfileRecord, updateMyProfile } from "../api";
import { AppButton, Banner, InputField, SectionCard } from "../components";
import { type EditReview, type EditStage, prepareProfileEdit, profileEditRecovery } from "../profile-edit";
import { useAppStyles } from "../theme-context";
import { asError, buildProfileForm, type ProfileFormState } from "../utils";

const labels = { ...profileContactLabels, lastName: "Last name", city: "City", area: "Area" };
const uncertain = "We couldn’t confirm the save. Reload your profile to see what changed.";

export function ProfileEditor({
  initialProfile, accessToken, busy, setBusy, reloadReason, setReloadReason, onProfileChange, onSessionInvalid
}: {
  initialProfile: ProfileRecord;
  accessToken: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  reloadReason: string | null;
  setReloadReason: (reason: string | null) => void;
  onProfileChange: (profile: ProfileRecord) => void;
  onSessionInvalid: () => void;
}): JSX.Element {
  const styles = useAppStyles();
  // Keep the original snapshot with the draft across same-account token renewals.
  const [baseline, setBaseline] = useState(initialProfile);
  const [form, setForm] = useState(() => buildProfileForm(initialProfile));
  const [review, setReview] = useState<EditReview | null>(null);
  const requiresReload = !!reloadReason || !baseline.editToken;
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const pending = useRef<EditStage | null>(null);
  const write = useRef<AbortController | null>(null);
  const revision = useRef(0);

  useLayoutEffect(() => {
    const invalidate = () => {
      revision.current++;
      if (pending.current === "save") {
        write.current?.abort();
        setReloadReason(uncertain);
      }
      write.current = null;
      pending.current = null;
      setBusy(false);
      setReview(null);
    };
    invalidate();
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active") invalidate();
    });
    return () => { revision.current++; write.current?.abort(); subscription.remove(); };
  }, [accessToken, setBusy, setReloadReason]);

  const field = (key: keyof ProfileFormState) => ({
    value: form[key],
    editable: !busy && !requiresReload,
    onChangeText: (value: string) => {
      setForm(previous => ({ ...previous, [key]: value }));
      setSuccess(null);
      setError(null);
      setReview(null);
    }
  });

  const submit = async (): Promise<void> => {
    if (pending.current) return;
    Keyboard.dismiss();
    const current = ++revision.current;
    pending.current = requiresReload ? "reload" : "preview";
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      let updated: ProfileRecord;
      if (requiresReload) {
        updated = await getMyProfile(accessToken);
      } else {
        const serviceCategories = parseServiceCategories(form.serviceCategories, baseline.serviceCategories);
        if (!serviceCategories) return setError(serviceFormatError);
        const edit = review?.edit ?? buildProfileEdit(baseline, { ...form, serviceCategories });
        if (!profileEditCount(edit.patch)) {
          setError("Edit a detail before saving.");
          return;
        }
        const next = await prepareProfileEdit(edit, review, accessToken);
        if (current !== revision.current) return;
        if ("review" in next) {
          setReview(next.review);
          return;
        }
        pending.current = "save";
        write.current = new AbortController();
        updated = await updateMyProfile(next.patch, accessToken, write.current.signal);
      }
      if (current !== revision.current) return;
      if (updated.userId !== initialProfile.userId || !updated.editToken) {
        setReview(null);
        setReloadReason("We couldn’t confirm your profile. Reload it before editing.");
        return;
      }
      setReview(null);
      setBaseline(updated);
      setForm(buildProfileForm(updated));
      setReloadReason(null);
      onProfileChange(updated);
      setSuccess(requiresReload ? "Profile reloaded." : "Profile updated.");
    } catch (cause) {
      if (current !== revision.current) return;
      setReview(null);
      const recovery = profileEditRecovery(cause, pending.current);
      if (recovery === "sign-out") return onSessionInvalid();
      if (recovery === "review") {
        setError("Check sharing again. Tap Save profile to review who can see your changes.");
      } else if (recovery === "stale") {
        setReloadReason("Your profile changed elsewhere. Reload it before you edit again.");
      } else if (recovery === "uncertain") {
        setReloadReason(uncertain);
      } else if (pending.current === "save") {
        setError(asError(cause, "Couldn’t save your changes. Check the details and try again."));
      } else {
        setError(requiresReload ? "Couldn’t reload your profile. Try again." : "Couldn’t check sharing. Try saving again.");
      }
    } finally {
      if (current === revision.current) {
        write.current = null;
        pending.current = null;
        setBusy(false);
      }
    }
  };

  const cancel = () => { if (!pending.current) setReview(null); };
  const recipients = review?.page?.items ?? [];
  const clearing = review?.edit.patch.clearFields ?? [];
  const more = !!review?.page?.nextCursor;
  const errorMessage = error ?? reloadReason;
  return (
    <SectionCard title="Edit profile">
      <InputField label="First name" {...field("firstName")} testID="profile-first-name" />
      <InputField label="Last name" {...field("lastName")} testID="profile-last-name" />
      <InputField label="City" {...field("city")} testID="profile-city" />
      <InputField label="Area" {...field("area")} testID="profile-area" />
      <InputField label="Services you offer (separated by commas)" {...field("serviceCategories")}
        placeholder="maid, plumber, electrician" testID="profile-service-categories" />

      <Text style={styles.dataTitle} accessibilityRole="header">Contact details</Text>
      <Text style={styles.cardBodyMuted}>Leave a detail blank to remove it. Changing your contact email won’t change how you sign in.</Text>
      <InputField label="Contact email" {...field("email")} autoComplete="email"
        textContentType="emailAddress" testID="profile-email" />
      <InputField label="Phone" {...field("phone")} autoComplete="tel"
        textContentType="telephoneNumber" testID="profile-phone" />
      <InputField label="Alternate phone" {...field("alternatePhone")} autoComplete="tel"
        textContentType="telephoneNumber" testID="profile-alternate-phone" />
      <InputField label="Address" {...field("fullAddress")} placeholder="House or flat number, street, area, city"
        multiline testID="profile-full-address" />
      {success && <Banner tone="success" message={success} testID="profile-saved" />}
      {errorMessage && <Banner tone="error" message={errorMessage} testID="profile-edit-error" />}
      {requiresReload && <Text style={styles.cardBodyMuted}>Reloading replaces this draft with your saved details.</Text>}
      <AppButton label={requiresReload ? "Reload profile" : "Save profile"} loading={busy} onPress={() => void submit()}
        testID={requiresReload ? "profile-reload" : "profile-save"} />

      {review && (
        <Modal visible onRequestClose={cancel}>
          <SafeAreaView style={styles.safeArea}>
            <ScrollView key={review.number} style={styles.appContent} contentContainerStyle={styles.screenScroll}>
              <View style={styles.screenHeader}>
                <Text accessibilityRole="header" style={styles.screenTitle}>
                  {recipients.length ? "Who can see your changes?" : "Remove saved details?"}
                </Text>
                {recipients.length > 0 && (
                  <Text style={styles.screenSubtitle}>These people keep their existing access. They can see new values as soon as you save.</Text>
                )}
              </View>
              {clearing.length > 0 && (
                <SectionCard title="Details to remove" testID="profile-removals">
                  {clearing.map(key => <Text key={key} style={styles.cardBody}>{labels[key]}</Text>)}
                  {review.edit.removed.length > 0 && recipients.length > 0 && (
                    <Text style={styles.cardBodyMuted}>Removed details disappear from your profile. If you add them again, anyone who still has access can see them.</Text>
                  )}
                </SectionCard>
              )}
              {recipients.length > 0 && (
                <SectionCard title={more || review.number > 1 ? `Shared details · Page ${review.number}` : "Shared details"}>
                  {recipients.map(person => (
                    <View key={person.userId} style={styles.reviewChoice} testID={`profile-recipient-${person.userId}`}>
                      <Text style={styles.dataTitle}>@{person.userId}</Text>
                      <Text style={styles.cardBodyMuted}>{person.fields.map(key => labels[key]).join(", ")}</Text>
                    </View>
                  ))}
                </SectionCard>
              )}
              <AppButton label={more ? "Next page" : "Save changes"} loading={busy}
                onPress={() => void submit()} testID={more ? "profile-review-next" : "profile-confirm"} />
              <AppButton label="Cancel" variant="secondary" disabled={busy} onPress={cancel} testID="profile-cancel" />
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </SectionCard>
  );
}
