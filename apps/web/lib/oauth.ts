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
