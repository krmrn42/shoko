import { parseSignupSource } from "@shoko/auth/signup-source";

const KEY = "shoko.ref";

/** Tab-scoped (sessionStorage, not a cookie); never leaves the browser until sign-up. First touch wins. */
export function rememberSignupSource(source: string): void {
  try {
    if (!window.sessionStorage.getItem(KEY)) window.sessionStorage.setItem(KEY, source);
  } catch {
    // Storage blocked: the sign-up URL's own ref still works.
  }
}

export function rememberedSignupSource(): string | null {
  try {
    return parseSignupSource(window.sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}
