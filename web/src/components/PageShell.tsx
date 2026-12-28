import { navigation } from "@illamhelp/shared-types/messages/navigation";
import type { ReactNode } from "react";

import { NavBar } from "./NavBar";

export function PageShell({ children, unreadCount }: { children: ReactNode; unreadCount?: number | null }): JSX.Element {
  return (
    <div className="page-shell">
      <a className="skip-link" href="#main-content">{navigation.skipToContent}</a>
      <NavBar unreadCount={unreadCount} />
      <main className="main-feed" id="main-content">
        {children}
      </main>
    </div>
  );
}
