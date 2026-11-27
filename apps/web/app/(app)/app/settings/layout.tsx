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
      {children}
    </>
  );
}
