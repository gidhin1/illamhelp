"use client";

import { analyticsPreferenceDescription, appearanceChoices } from "@illamhelp/shared-types";
import Link from "next/link";
import { useSyncExternalStore } from "react";

import { PageShell } from "@/components/PageShell";
import { RequireSession } from "@/components/session/RequireSession";
import { useThemePreference } from "@/components/ThemeProvider";
import { Banner, Button, Card, SectionHeader } from "@/components/ui/primitives";
import { analyticsPreferenceStatus, analyticsSaveWarning, setAnalyticsConsent, subscribeAnalyticsConsent } from "@/lib/analytics";

const shortcuts = [
  { title: "Contact sharing", detail: "Choose who can see your contact details.", href: "/consent", label: "Manage contact sharing" },
  { title: "Profile", detail: "Update your details, services, and work samples.", href: "/profile", label: "Edit profile" },
  { title: "Alerts", detail: "Check updates and manage what you’ve read.", href: "/notifications", label: "View alerts" }
];

export default function SettingsPage(): JSX.Element {
  const { preference, setPreference } = useThemePreference();
  const analytics = useSyncExternalStore(subscribeAnalyticsConsent, analyticsPreferenceStatus, () => null);
  const retry = analytics === "retry-withdrawal";
  const changeAnalytics = (enabled: boolean): void => {
    setAnalyticsConsent({ analytics: enabled ? "granted" : "denied", ads: "denied" });
  };

  return (
    <PageShell>
      <section className="section">
        <div className="container stack settings-feed">
          <SectionHeader title="Account settings" />
          <RequireSession>
            <div className="stack">
              <Card variant="action" className="stack">
                <h2>Appearance</h2>
                <p className="muted-text">Choose how IllamHelp looks in this browser.</p>
                <div role="group" aria-label="Appearance" className="alert-actions">
                  {appearanceChoices.map(({ value, label }) => (
                    <Button key={value} type="button" variant={preference === value ? "primary" : "secondary"}
                      aria-pressed={preference === value} onClick={() => setPreference(value)}>{label}</Button>
                  ))}
                </div>
              </Card>
              <Card variant="action" className="stack">
                <h2>Analytics</h2>
                <p className="muted-text" id="analytics-preference-description">{analyticsPreferenceDescription}</p>
                {(retry || analytics === "retry-grant") && <Banner tone="error">{analyticsSaveWarning}</Banner>}
                <div className="alert-actions">
                  <span role="status" data-testid="settings-analytics-status">{analytics === null ? "Loading preference…" : analytics === "granted" ? "Analytics on" : "Analytics off"}</span>
                  <Button type="button" variant="secondary" aria-describedby="analytics-preference-description" disabled={analytics === null}
                    onClick={() => changeAnalytics(!retry && analytics !== "granted")}>
                    {retry ? "Retry saving" : analytics === "granted" ? "Turn off analytics" : "Turn on analytics"}
                  </Button>
                  {(analytics === "unset" || analytics === "retry-grant") &&
                    <Button type="button" variant="secondary" onClick={() => changeAnalytics(false)}>Decline analytics</Button>}
                </div>
              </Card>
              <Card variant="action" className="stack">
                <h2>Delete your account</h2>
                <p className="muted-text">Permanently remove your IllamHelp account and associated data.</p>
                <div><Link className="button secondary" href="/delete-account">Review account deletion</Link></div>
              </Card>
              <div className="card-row-list">
                {shortcuts.map(({ title, detail, href, label }) => (
                  <div className="card-list-row settings-row" key={href}>
                    <div><h2>{title}</h2><p className="muted-text">{detail}</p></div>
                    <Link className="button secondary" href={href}>{label}</Link>
                  </div>
                ))}
                <div className="card-list-row stack">
                  <h2>Help and support</h2>
                  <div className="legal-link-row">
                    <Link className="button ghost" href="/help">Open Help</Link>
                    <Link className="button ghost" href="/privacy-policy">Privacy Policy</Link>
                    <Link className="button ghost" href="/terms">Terms</Link>
                    <Link className="button ghost" href="/faq">FAQ</Link>
                  </div>
                </div>
              </div>
            </div>
          </RequireSession>
        </div>
      </section>
    </PageShell>
  );
}
