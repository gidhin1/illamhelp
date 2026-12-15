import type { Metadata } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import type { ReactNode } from "react";

import { AnalyticsConsentBanner } from "@/components/analytics/AnalyticsConsentBanner";
import { AnalyticsProvider } from "@/components/analytics/AnalyticsProvider";
import { SessionProvider } from "@/components/session/SessionProvider";
import { ThemeInit, ThemeSync } from "@/components/ThemeProvider";

import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-body"
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-display"
});

export const metadata: Metadata = {
  title: "IllamHelp",
  description: "Find or offer home services across India. Choose who can see your contact details."
};

export default function RootLayout({ children }: { children: ReactNode }): JSX.Element {
  return (
    <html suppressHydrationWarning lang="en" className={`${inter.variable} ${spaceGrotesk.variable}`}>
      <body>
        <ThemeInit />
        <ThemeSync />
        <SessionProvider>
          <AnalyticsProvider>{children}</AnalyticsProvider>
          <AnalyticsConsentBanner />
        </SessionProvider>
      </body>
    </html>
  );
}
