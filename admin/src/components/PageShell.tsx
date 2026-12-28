import type { ReactNode } from "react";
import { staffNavigation } from "@illamhelp/shared-types/messages/staffNavigation";

import { NavBar } from "./NavBar";

export function PageShell({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <div className="page-shell">
      <a className="skip-link" href="#main-content">{staffNavigation.skipToContent}</a>
      <NavBar />
      <main className="main-feed" id="main-content">
        {children}
      </main>
    </div>
  );
}
