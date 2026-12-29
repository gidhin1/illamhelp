"use client";

import { useEffect, useRef, useState } from "react";
import {
  buildProfileEdit, formatServiceCategories, formatUiError, parseServiceCategories, serviceFormatError, profileContactLabels, profileEditCount,
  type ProfileContactKey, type ProfileSharingPage
} from "@illamhelp/shared-types";
import { Dialog } from "@illamhelp/ui-web/dialog";

import { Banner, Button, Card, Field, TextInput } from "@/components/ui/primitives";
import { ApiRequestError, getMyProfile, getProfileSharingImpact, updateMyProfile, type ProfileRecord } from "@/lib/api";

function buildForm(profile: ProfileRecord) {
  return {
    firstName: profile.firstName,
    lastName: profile.lastName ?? "",
    city: profile.city ?? "",
    area: profile.area ?? "",
    serviceCategories: formatServiceCategories(profile.serviceCategories),
    email: profile.contact.email ?? "",
    phone: profile.contact.phone ?? "",
    alternatePhone: profile.contact.alternatePhone ?? "",
    fullAddress: profile.contact.fullAddress ?? ""
  };
}

type Review = {
  edit: ReturnType<typeof buildProfileEdit>;
  page: ProfileSharingPage;
  pageNumber: number;
};

const contacts = Object.keys(profileContactLabels) as ProfileContactKey[];

export function ProfileEditor({ profile, accessToken, busy, setBusy, reloadNotice, setReloadNotice, onUpdated }: {
  profile: ProfileRecord;
  accessToken: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
  reloadNotice: string | null;
  setReloadNotice: (notice: string | null) => void;
  onUpdated: (profile: ProfileRecord) => void;
}) {
  const [form, setForm] = useState(() => buildForm(profile));
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const operation = useRef<AbortController | null>(null);

  useEffect(() => () => {
    // A late preview must never send a patch after navigation or an account change.
    operation.current?.abort();
  }, []);

  function change(field: keyof typeof form, value: string) {
    setSuccess(false);
    setError(null);
    setForm(previous => ({ ...previous, [field]: value }));
  }

  function input(field: keyof typeof form) {
    return {
      value: form[field],
      disabled: busy || !!review,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => change(field, event.target.value)
    };
  }

  async function submit(action: "save" | "continue" | "reload") {
    if (operation.current || (reloadNotice && action !== "reload")) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setSuccess(false);
    setError(null);
    let writing = false;
    try {
      if (action === "reload") {
        const fresh = await getMyProfile(accessToken);
        if (controller.signal.aborted || fresh.userId !== profile.userId) return;
        onUpdated(fresh);
        setForm(buildForm(fresh));
        setReloadNotice(null);
        return;
      }
      // Page and confirm exactly the change first submitted, never a later draft.
      const serviceCategories = parseServiceCategories(form.serviceCategories, profile.serviceCategories);
      if (!serviceCategories) return setError(serviceFormatError);
      const edit = review?.edit ?? buildProfileEdit(profile, { ...form, serviceCategories });
      if (!profileEditCount(edit.patch)) {
        setError("Change a field before saving your profile.");
        return;
      }
      let page = review?.page;
      if (edit.contacts.length && (!page || page.nextCursor)) {
        page = await getProfileSharingImpact(edit.contacts, accessToken, page?.nextCursor ?? undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (page.editToken !== edit.patch.editToken) {
          throw new ApiRequestError("Profile changed", 409);
        }
        if (review || page.items.length || page.nextCursor || edit.removed.length) {
          setReview({ edit, page, pageNumber: (review?.pageNumber ?? 0) + 1 });
          return;
        }
      }
      if (edit.contacts.length && !page?.sharingToken) {
        throw new Error("We couldn’t check who has access. Save again to review sharing.");
      }
      writing = true;
      const updated = await updateMyProfile({ ...edit.patch, sharingToken: page?.sharingToken ?? undefined }, accessToken);
      if (controller.signal.aborted || updated.userId !== profile.userId) return;
      onUpdated(updated);
      setForm(buildForm(updated));
      setReview(null);
      setSuccess(true);
    } catch (failure) {
      if (controller.signal.aborted) return;
      setReview(null);
      if (failure instanceof ApiRequestError && ["SHARING_REVIEW_REQUIRED", "PAGE_RESTART_REQUIRED"].includes(failure.code ?? "")) {
        setError("Your sharing review expired. Save again to check who has access.");
      } else if (failure instanceof ApiRequestError && failure.statusCode === 409) {
        setReloadNotice("Your profile or sharing permissions changed. Reload to see the latest details and discard this draft.");
      } else if (writing && (!(failure instanceof ApiRequestError) || failure.statusCode === 408 || failure.statusCode >= 500)) {
        setReloadNotice("We couldn’t confirm the save. Reload your profile to check what was saved before editing again.");
      } else {
        setError(formatUiError(failure, action === "reload"
          ? "Couldn’t reload your profile. Check your connection and try again."
          : "Couldn’t check your changes. Check your connection and try again."));
      }
    } finally {
      operation.current = null;
      setBusy(false);
    }
  }

  if (reloadNotice) {
    return (
      <Card id="profile-editor" variant="action" className="stack profile-edit-card">
        <h3>Edit profile</h3>
        <Banner tone="error">{error ?? reloadNotice}</Banner>
        <div className="privacy-decision-actions">
          <Button type="button" loading={busy} onClick={() => void submit("reload")}>Reload profile</Button>
        </div>
      </Card>
    );
  }

  return (
    <Card id="profile-editor" variant="action" className="stack profile-edit-card">
      <h3>Edit profile</h3>
      <form className="stack" onSubmit={event => {
        event.preventDefault();
        if (!review) void submit("save");
      }}>
        <div className="grid two">
          <Field label="First name" hint="Required">
            <TextInput {...input("firstName")} required minLength={2} maxLength={80} />
          </Field>
          <Field label="Last name">
            <TextInput {...input("lastName")} maxLength={80} />
          </Field>
          <Field label="City">
            <TextInput {...input("city")} maxLength={80} />
          </Field>
          <Field label="Area">
            <TextInput {...input("area")} maxLength={80} />
          </Field>
        </div>
        <Field label="Services you offer" hint="Separate services with commas. For example, plumbing, cleaning.">
          <TextInput {...input("serviceCategories")} />
        </Field>
        <div>
          <h4>Contact details</h4>
          <p className="muted-text">If you change a shared detail, you’ll see who can view it before you save.</p>
        </div>
        <div className="grid two">
          {contacts.map(key => {
            const label = profileContactLabels[key];
            const saved = profile.contact[key];
            const phone = key === "phone" || key === "alternatePhone";
            const removing = saved && !form[key].trim();
            return (
              <Field key={key} label={label} hint={key === "email" ? "Your sign-in and recovery email stays the same." : undefined}>
                <div className="profile-contact-input">
                  <TextInput {...input(key)} type={phone ? "tel" : key === "email" ? "email" : "text"}
                    data-testid={phone ? key === "phone" ? "profile-phone-input" : "profile-alt-phone-input" : undefined}
                    minLength={phone ? 8 : key === "fullAddress" ? 5 : undefined}
                    maxLength={phone ? 20 : key === "email" ? 120 : 240} />
                  {saved && (
                    <Button type="button" variant="ghost" disabled={busy || !!review}
                      aria-label={`${removing ? "Restore" : "Clear"} ${label.toLowerCase()}`}
                      onClick={() => change(key, removing ? saved : "")}>
                      {removing ? "Restore" : "Clear"}
                    </Button>
                  )}
                </div>
              </Field>
            );
          })}
        </div>
        {error && <Banner tone="error">{error}</Banner>}
        {success && <Banner tone="success">Profile updated.</Banner>}
        <div className="privacy-decision-actions">
          <Button type="submit" loading={busy && !review} disabled={!!review}>Save profile</Button>
        </div>
      </form>
      {review && (
        <Dialog open titleId="profile-sharing-review" onClose={() => { if (!busy) setReview(null); }}>
          <h2 id="profile-sharing-review">Review contact changes</h2>
          {review.edit.removed.length > 0 && (
            <p>You’re removing <strong>{review.edit.removed.map(key => profileContactLabels[key].toLowerCase()).join(", ")}</strong> from your profile.</p>
          )}
          {review.page.items.length > 0 && (
            <>
              <p>These people already have access. They’ll see any changes you save.</p>
              <dl className="card-summary-list profile-contact-review" key={review.pageNumber}
                aria-label={`People with access, page ${review.pageNumber}`} tabIndex={0}>
                {review.page.items.map(person => (
                  <div key={person.userId}>
                    <dt>@{person.userId}</dt>
                    <dd>{person.fields.map(key =>
                      profileContactLabels[key] + (review.edit.removed.includes(key) ? " (removed)" : "")
                    ).join(", ")}</dd>
                  </div>
                ))}
              </dl>
              <p className="muted-text">Permissions stay active even if you remove a detail and add it again. To stop sharing, go to Privacy.</p>
            </>
          )}
          <div className="privacy-decision-actions">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setReview(null)}>Keep editing</Button>
            <Button type="button" loading={busy} onClick={() => void submit("continue")}>
              {review.page.nextCursor ? "Review next page" : "Save changes"}
            </Button>
          </div>
        </Dialog>
      )}
    </Card>
  );
}
