const SCOPE_WORDS: Record<string, string> = {
  "libraries:read": "Search and read the libraries you can access",
  openid: "Confirm who you are",
  profile: "See your name",
  email: "See your email address",
  offline_access: "Stay connected until you revoke access",
};

/** Plain-language list for the consent screen. Unknown scopes are shown verbatim. */
export function describeScopes(scope: string | undefined): string[] {
  const scopes = (scope ?? "").split(" ").filter(Boolean);
  return scopes.map((s) => SCOPE_WORDS[s] ?? s);
}

export function hostOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.host : null;
  } catch {
    return null;
  }
}

/**
 * Serialise Next.js `searchParams` back into a query string, keeping repeated keys.
 * Better Auth's signed authorization query repeats `ba_param`; joining arrays with commas
 * (what `new URLSearchParams(record)` does) breaks the signature.
 */
export function toQueryString(params: Record<string, string | string[] | undefined>): string {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of ([] as Array<string | undefined>).concat(value))
      if (v !== undefined) out.append(key, v);
  }
  return out.toString();
}

export function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
