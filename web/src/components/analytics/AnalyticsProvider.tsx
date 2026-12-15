"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { useSession } from "@/components/session/SessionProvider";
import {
  captureUtmFromLocation,
  identifyAnalyticsUser,
  resetAnalytics,
  watchAnalyticsBoundaries,
  trackPageView
} from "@/lib/analytics";

export function AnalyticsProvider({ children }: { children: ReactNode }): JSX.Element {
  const pathname = usePathname();
  const { user, loading } = useSession();
  const initialized = useRef(false);
  const previous = useRef<string | null>(null);

  useEffect(watchAnalyticsBoundaries, []);

  useEffect(() => {
    if (loading) return;
    if (user) identifyAnalyticsUser(user.userId);
    else if (initialized.current) resetAnalytics();
    if (!initialized.current) {
      captureUtmFromLocation();
      initialized.current = true;
    }
  }, [loading, user]);

  useEffect(() => {
    if (loading || !pathname || pathname === previous.current) return;
    previous.current = pathname;
    trackPageView(pathname);
  }, [pathname, loading]);

  return <>{children}</>;
}
