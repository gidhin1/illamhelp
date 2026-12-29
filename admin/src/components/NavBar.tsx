"use client";

import { ActionControl } from "@illamhelp/ui-web";
import { staff } from "@illamhelp/shared-types/messages/staff";
import { staffNavigation } from "@illamhelp/shared-types/messages/staffNavigation";
import { readStaff, staffRecovery } from "@illamhelp/shared-types/messages/staffRecovery";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BadgeCheck,
  FileSearch,
  LayoutDashboard,
  LogOut,
  Flag,
  ShieldAlert,
  User
} from "lucide-react";

import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/primitives";

const webAppUrl = process.env.NEXT_PUBLIC_WEB_APP_URL?.replace(/\/$/, "") ?? "http://localhost:3000";

export function NavBar(): React.JSX.Element | null {
  const pathname = usePathname();
  const { user, hasAdminAccess, reviewAccess, signOut } = useSession();
  if (!user || !hasAdminAccess || pathname === "/auth/login") return null;
  const signOutLabel = readStaff(staff)?.signOut ?? staffRecovery.signOut;
  const navLinks = [
    { href: "/", label: staffNavigation.dashboard, Icon: LayoutDashboard },
    ...(reviewAccess?.moderation ? [{ href: "/moderation", label: staffNavigation.moderation, Icon: ShieldAlert }] : []),
    ...(reviewAccess?.verification || reviewAccess?.assignment ? [{
      href: "/verifications",
      label: staffNavigation.verifications,
      shortLabel: staffNavigation.verificationShort,
      Icon: BadgeCheck
    }] : []),
    ...(reviewAccess?.safetyLead || reviewAccess?.safety ? [{
      href: "/safety", label: staffNavigation.safety, shortLabel: staffNavigation.safetyShort, Icon: Flag
    }] : []),
    { href: "/audit", label: staffNavigation.audit, shortLabel: staffNavigation.auditShort, Icon: FileSearch }
  ];

  const mobileBottomNav = (
    <nav className="bottom-nav" aria-label={staffNavigation.navigation}>
      {navLinks.map(({ href, label, shortLabel = label, Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link key={href} href={href} aria-label={label} aria-current={active ? "page" : undefined} className="admin-tab">
            <Icon size={20} aria-hidden="true" />
            <span>{shortLabel}</span>
          </Link>
        );
      })}
      <ActionControl onClick={signOut} className="admin-tab">
        <LogOut size={20} aria-hidden="true" />
        <span>{signOutLabel}</span>
      </ActionControl>
    </nav>
  );

  const desktopSidebar = (
    <nav className="sidebar-nav" aria-label={staffNavigation.navigation}>
      <Link
        href="/"
        aria-label={staffNavigation.dashboard}
        title={staffNavigation.dashboard}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          padding: "12px",
          marginBottom: "var(--spacing-xl)",
          color: "var(--brand)",
          maxWidth: "100%"
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: "32px",
            height: "32px",
            flexShrink: 0,
            borderRadius: "50%",
            background: "linear-gradient(145deg, var(--brand), var(--brand-2))",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--on-strong)",
            fontWeight: "bold",
            fontSize: "18px"
          }}
        >
          A
        </div>
        <span
          className="display-title sidebar-brand-label"
          style={{ fontSize: "1.25rem", color: "var(--ink)" }}
        >
          {staffNavigation.brand}
        </span>
      </Link>

      <div style={{ display: "flex", flexDirection: "column", gap: "8px", width: "100%", flex: 1 }}>
        {navLinks.map((link) => {
          const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
          const Icon = link.Icon;
          return (
            <Link
              key={link.href}
              href={link.href}
              aria-label={link.label}
              aria-current={active ? "page" : undefined}
              title={link.label}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "16px",
                padding: "12px",
                borderRadius: "var(--radius-md)",
                color: active ? "var(--ink)" : "var(--muted)",
                background: active ? "var(--surface-hover)" : "transparent",
                fontWeight: active ? 700 : 600,
                fontSize: "var(--font-md)"
              }}
              className="nav-item-hover"
            >
              <Icon size={26} aria-hidden="true" strokeWidth={active ? 2.3 : 2} />
              <span className="sidebar-label">{link.label}</span>
            </Link>
          );
        })}
      </div>

      <div style={{ width: "100%", padding: "12px", marginTop: "auto" }}>
        <div style={{ display: "flex", gap: "10px", alignItems: "center", marginBottom: "16px" }}>
          <User size={36} color="var(--brand)" aria-hidden="true" />
          <div className="sidebar-label">
            <div style={{ fontWeight: 600 }}><bdi>{user.publicUserId}</bdi></div>
            <div className="pill" style={{ padding: "2px 6px", fontSize: "0.7rem", marginTop: 4 }}>
              {user.roles.includes("admin") ? staffNavigation.admin : staffNavigation.support}
            </div>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          onClick={signOut}
          aria-label={signOutLabel}
          title={signOutLabel}
          className="admin-sidebar-action"
        >
          <LogOut size={18} aria-hidden="true" />
          <span className="sidebar-label">{signOutLabel}</span>
        </Button>
        <div className="sidebar-links">
          <a href={`${webAppUrl}/privacy-policy`} target="_blank" rel="noreferrer">{staffNavigation.privacy}</a>
          <a href={`${webAppUrl}/terms`} target="_blank" rel="noreferrer">{staffNavigation.terms}</a>
          <a href={`${webAppUrl}/faq`} target="_blank" rel="noreferrer">{staffNavigation.faq}</a>
          <a href={`${webAppUrl}/help`} target="_blank" rel="noreferrer">{staffNavigation.help}</a>
        </div>
      </div>
    </nav>
  );

  return (
    <>
      {desktopSidebar}
      {mobileBottomNav}
    </>
  );
}
