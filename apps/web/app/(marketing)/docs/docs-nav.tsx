"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavGroup } from "../_lib/content";

export function DocsNav({ groups }: { groups: NavGroup[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Documentation" className="space-y-7 text-sm">
      {groups.map((g) => (
        <div key={g.title}>
          <h2 className="mb-2 font-mono text-xs tracking-wider text-muted uppercase">{g.title}</h2>
          <ul>
            {g.items.map((item) => {
              const active = pathname === item.href;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={
                      active
                        ? "-mx-2 block bg-fg px-2 py-1 font-medium text-bg no-underline"
                        : "-mx-2 block px-2 py-1 hover:bg-wash"
                    }
                  >
                    {item.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
