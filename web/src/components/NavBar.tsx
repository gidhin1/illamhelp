"use client";

import { navigation } from "@illamhelp/shared-types/messages/navigation";

import { alertBadge } from "@illamhelp/shared-types/messages/alertBadge";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  BriefcaseBusiness,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  House,
  LockKeyhole,
  Menu,
  Moon,
  Settings,
  ShieldCheck,
  UserRound,
  UsersRound
} from "lucide-react";

import {
  BOTTOM_BAR_NAV,
  DRAWER_NAV,
  MOBILE_NAVIGATION,
  legalPages,
  type AppNavIcon,
  type AppNavItem,
  type ThemePreference
} from "@illamhelp/shared-types";

import { useSession } from "@/components/session/SessionProvider";
import { useThemePreference } from "@/components/ThemeProvider";
import { useNavUnreadCount, type UnreadCount } from "@/lib/use-alerts";

const desktopLinks = [
  MOBILE_NAVIGATION.find((item) => item.key === "home"),
  MOBILE_NAVIGATION.find((item) => item.key === "jobs")?.children?.[0],
  MOBILE_NAVIGATION.find((item) => item.key === "people"),
  MOBILE_NAVIGATION.find((item) => item.key === "privacy"),
  MOBILE_NAVIGATION.find((item) => item.key === "alerts"),
  MOBILE_NAVIGATION.find((item) => item.key === "verify"),
  MOBILE_NAVIGATION.find((item) => item.key === "profile")
].filter(Boolean) as AppNavItem[];

function isActivePath(pathname: string, href?: string): boolean {
  if (!href) return false;
  if (href === "/") {
    return pathname === "/";
  }
  if (href === "/jobs/discover") {
    return pathname === "/jobs" || pathname.startsWith("/jobs/");
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavIcon({ name, className }: { name: AppNavIcon; className?: string }): JSX.Element {
  const props = { "aria-hidden": true, className, size: 22, strokeWidth: 1.9 };
  switch (name) {
    case "home":
      return <House {...props} />;
    case "people":
      return <UsersRound {...props} />;
    case "profile":
      return <UserRound {...props} />;
    case "verify":
      return <ShieldCheck {...props} />;
    case "jobs":
      return <BriefcaseBusiness {...props} />;
    case "alerts":
      return <Bell {...props} />;
    case "privacy":
      return <LockKeyhole {...props} />;
    case "settings":
      return <Settings {...props} />;
    case "help":
      return <CircleHelp {...props} />;
    case "menu":
      return <Menu {...props} />;
    case "theme":
      return <Moon {...props} />;
    case "chevronDown":
      return <ChevronDown {...props} />;
    case "chevronRight":
      return <ChevronRight {...props} />;
    default:
      return <CircleHelp {...props} />;
  }
}

const themeModes: ThemePreference[] = ["system", "dark", "light"];

function ThemeButtons(): JSX.Element {
  const { preference, setPreference } = useThemePreference();
  return (
    <div className="mobile-theme-row">
      {themeModes.map((mode) => {
        const active = mode === preference;
        return (
          <button
            key={mode}
            type="button"
            className={`mobile-theme-chip ${active ? "active" : ""}`}
            onClick={() => setPreference(mode)}
            aria-pressed={active}
          >
            {navigation[mode]}
          </button>
        );
      })}
    </div>
  );
}

function UnreadBadge({ count, drawer = false }: { count: UnreadCount; drawer?: boolean }) {
  if (count === undefined || count === 0) return null;
  const description = count === null ? alertBadge.unknownHint : alertBadge.description({ count });
  return (
    <span className="badge" data-testid={drawer ? "drawer-alerts-badge" : "nav-notifications-unread-badge"}
      role="img" title={description} aria-label={description}
      style={{ position: "absolute", top: drawer ? -6 : -8, insetInlineEnd: drawer ? -10 : -12 }}>
      {count === null ? "?" : count > 99 ? "99+" : count}
    </span>
  );
}

export function NavBar({ unreadCount }: { unreadCount?: UnreadCount } = {}): JSX.Element {
  const pathname = usePathname();
  const prefetch = pathname === "/auth/login" ? false : undefined;
  const { user, accessToken, signOut } = useSession();
  const inbox = pathname === "/notifications";
  const fetchedUnread = useNavUnreadCount(inbox ? undefined : user?.userId, accessToken, pathname);
  const unreadAlerts = inbox ? unreadCount : fetchedUnread;
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [jobsExpanded, setJobsExpanded] = useState(false);
  const drawerToggleRef = useRef<HTMLButtonElement>(null);
  const drawerPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMobileDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    setJobsExpanded(pathname.startsWith("/jobs"));
  }, [pathname]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const panel = drawerPanelRef.current;
    if (!panel) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const fallbackFocus = drawerToggleRef.current;
    panel.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setMobileDrawerOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])")
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      (previouslyFocused ?? fallbackFocus)?.focus();
    };
  }, [mobileDrawerOpen]);

  // The Jobs tab covers every job route. Only one list within its drawer is current.
  const currentList = DRAWER_NAV.find((item) => item.key === "jobs")?.children?.find(
    (item) => item.webHref && (pathname === item.webHref || pathname.startsWith(`${item.webHref}/`))
  );
  const currentTitle = useMemo(() => {
    const match = currentList ?? MOBILE_NAVIGATION.find((item) => isActivePath(pathname, item.webHref));
    const legalPage = Object.values(legalPages).find((page) => page.href === pathname);
    return match?.mobileTitle ?? legalPage?.label;
  }, [currentList, pathname]);

  return (
    <>
      <header className="mobile-shell-header">
        <button
          ref={drawerToggleRef}
          type="button"
          className="mobile-shell-icon-button"
          onClick={() => setMobileDrawerOpen(true)}
          aria-label={navigation.openMenu}
          aria-expanded={mobileDrawerOpen}
          aria-controls="mobile-navigation-drawer"
          data-testid="mobile-drawer-toggle"
        >
          <NavIcon name="menu" />
        </button>
        <div className="mobile-shell-header-copy">
          <span className="mobile-shell-title">{currentTitle ?? "IllamHelp"}</span>
          {currentTitle ? <span className="mobile-shell-subtitle">IllamHelp</span> : null}
        </div>
        {user ? (
          <Link prefetch={prefetch} href="/profile" className="mobile-shell-avatar" aria-label={navigation.openProfile}>
            {user.publicUserId.slice(0, 1).toUpperCase()}
          </Link>
        ) : (
          <Link prefetch={prefetch} href="/auth/login" className="mobile-shell-icon-button" aria-label={navigation.signIn}>
            <NavIcon name="profile" />
          </Link>
        )}
      </header>

      <aside className="sidebar-nav">
        <Link prefetch={prefetch} href="/" className="sidebar-brand" aria-label={navigation.homeLink}>
          <span className="brand-mark" aria-hidden="true">I</span>
          <span className="nav-label sidebar-brand-label">
            IllamHelp
          </span>
        </Link>
        <nav className="sidebar-menu" aria-label={navigation.navigation}>
          {desktopLinks.map((link) => {
            const active = isActivePath(pathname, link.webHref);
            return (
              <Link prefetch={prefetch} key={link.key} href={link.webHref ?? "/"} className={`sidebar-link ${active ? "active" : ""}`} aria-label={link.label} aria-current={active ? "page" : undefined} title={link.label}>
                <span style={{ position: "relative", display: "inline-flex" }}>
                  <NavIcon name={link.icon} />
                  {link.key === "alerts" && user ? <UnreadBadge count={unreadAlerts} /> : null}
                </span>
                <span className="nav-label sidebar-link-label">{link.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="sidebar-footer">
          {user ? (
            <>
              <div className="card soft sidebar-user-chip">{user.publicUserId}</div>
              <Link prefetch={prefetch} href="/settings" className="sidebar-session-action button ghost"
                aria-label={navigation.settings} title={navigation.settings} aria-current={pathname === "/settings" ? "page" : undefined}>
                <NavIcon name="settings" className="sidebar-action-glyph" />
                <span className="sidebar-action-label">{navigation.settings}</span>
              </Link>
              <button type="button" className="sidebar-session-action button ghost" onClick={signOut} aria-label={navigation.signOut} title={navigation.signOut}>
                <NavIcon name="profile" className="sidebar-action-glyph" />
                <span className="sidebar-action-label">{navigation.signOut}</span>
              </button>
            </>
          ) : (
            <div className="sidebar-footer-actions">
              <Link prefetch={prefetch} href="/auth/login" className="button ghost sidebar-session-action" aria-label={navigation.signIn} title={navigation.signIn}>
                <NavIcon name="profile" className="sidebar-action-glyph" />
                <span className="sidebar-action-label">{navigation.signIn}</span>
              </Link>
              <Link prefetch={prefetch} href="/auth/register" className="button sidebar-session-action" aria-label={navigation.create} title={navigation.create}>
                <NavIcon name="people" className="sidebar-action-glyph" />
                <span className="sidebar-action-label">{navigation.create}</span>
              </Link>
            </div>
          )}
        </div>
      </aside>

      <nav className="bottom-nav mobile-bottom-nav" aria-label={navigation.navigation}>
        {BOTTOM_BAR_NAV.map((link) => {
          const active = isActivePath(pathname, link.webHref);
          return (
            <Link
              prefetch={prefetch}
              key={link.key}
              href={link.webHref ?? "/"}
              className={`mobile-bottom-link ${active ? "active" : ""}`}
              aria-label={link.label}
              aria-current={active ? "page" : undefined}
              data-testid={`tab-${link.key}`}
            >
              <NavIcon name={link.icon} />
              <span className="mobile-bottom-label">{link.label}</span>
            </Link>
          );
        })}
      </nav>

      {mobileDrawerOpen ? (
        <div className="mobile-drawer-layer" data-testid="mobile-drawer-layer">
          <button
            type="button"
            className="mobile-drawer-scrim"
            aria-label={navigation.closeMenu}
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div
            className="mobile-drawer-panel motion-drawer"
            id="mobile-navigation-drawer"
            ref={drawerPanelRef}
            role="dialog"
            aria-modal="true"
            aria-label={navigation.menu}
            tabIndex={-1}
          >
            <div className="mobile-drawer-profile card soft">
              <div className="mobile-drawer-avatar">{user ? user.publicUserId.slice(0, 1).toUpperCase() : "?"}</div>
              <div>
                <div className="mobile-drawer-brand">IllamHelp</div>
                <div className="mobile-drawer-handle">{user ? `@${user.publicUserId}` : navigation.guest}</div>
              </div>
            </div>

            <div className="mobile-drawer-section">
              <div className="mobile-drawer-section-title">{navigation.theme}</div>
              <ThemeButtons />
            </div>

            <div className="mobile-drawer-section">
              <div className="mobile-drawer-section-title">{navigation.navigation}</div>
              {DRAWER_NAV.map((item) => {
                if (item.key === "jobs") {
                  const active = pathname.startsWith("/jobs");
                  return (
                    <div key={item.key} className="mobile-drawer-group">
                      <button
                        type="button"
                        className={`mobile-drawer-link ${active ? "active" : ""}`}
                        onClick={() => setJobsExpanded((open) => !open)}
                        data-testid="drawer-nav-jobs-toggle"
                        aria-expanded={jobsExpanded}
                      >
                        <span className="mobile-drawer-link-icon"><NavIcon name={item.icon} /></span>
                        <span>{item.label}</span>
                        <span className="mobile-drawer-link-chevron">
                          <NavIcon name={jobsExpanded ? "chevronDown" : "chevronRight"} />
                        </span>
                      </button>
                      {jobsExpanded ? (
                        <div className="mobile-drawer-children">
                          {item.children?.map((child) => {
                            const childActive = currentList?.key === child.key;
                            return (
                              <Link
                                prefetch={prefetch}
                                key={child.key}
                                href={child.webHref ?? "/jobs/discover"}
                                className={`mobile-drawer-child ${childActive ? "active" : ""}`}
                                aria-current={childActive ? "page" : undefined}
                                data-testid={`drawer-nav-${child.key}`}
                              >
                                {child.label}
                              </Link>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                }

                const active = isActivePath(pathname, item.webHref);
                return (
                  <Link
                    prefetch={prefetch}
                    key={item.key}
                    href={item.webHref ?? "/"}
                    className={`mobile-drawer-link ${active ? "active" : ""}`}
                    aria-current={active ? "page" : undefined}
                    data-testid={`drawer-nav-${item.key}`}
                  >
                    <span className="mobile-drawer-link-icon" style={{ position: "relative" }}>
                      <NavIcon name={item.icon} />
                      {item.key === "alerts" && user ? <UnreadBadge count={unreadAlerts} drawer /> : null}
                    </span>
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>

            {user ? (
              <button type="button" className="mobile-drawer-signout" onClick={signOut} data-testid="drawer-signout">
                {navigation.signOut}
              </button>
            ) : (
              <div className="mobile-drawer-auth-actions">
                <Link prefetch={prefetch} href="/auth/login" className="button secondary">{navigation.signIn}</Link>
                <Link prefetch={prefetch} href="/auth/register" className="button">{navigation.create}</Link>
              </div>
            )}
          </div>
        </div>
      ) : null}

    </>
  );
}
