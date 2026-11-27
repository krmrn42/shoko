import type { ReactNode } from "react";
import { SettingsNav } from "./settings-nav";

/** Settings: one area with its own sub-navigation (Organization, Billing, Account). */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      </header>
      <SettingsNav />
      {/* Names on these pages are text people chose (a person, an organization, a Google
          account): one unbroken run of 80 characters must wrap, not widen the page at phone
          width. `overflow-wrap` is inherited, so this covers every Settings page. */}
      <div className="[overflow-wrap:anywhere]">{children}</div>
    </>
  );
}
