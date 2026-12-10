import type { Metadata } from "next";
import type { ReactNode } from "react";

/**
 * Issue #79: sign-in, sign-up and the other account screens are for people with a reason to
 * be there, not search results. Each page keeps its own title.
 */
export const metadata: Metadata = { robots: { index: false } };

export default function AuthLayout({ children }: { children: ReactNode }) {
  return children;
}
