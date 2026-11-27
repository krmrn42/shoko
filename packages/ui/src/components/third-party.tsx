import { forwardRef, type ButtonHTMLAttributes } from "react";

// ---------------------------------------------------------------------------
// Third-party marks (D21a)
//
// A third party's mark or button is drawn as its owner's brand guidelines require, not in
// Shoko's black and white. Each lives here with its styles in ../third-party.css and its
// assets in ../third-party/, so nothing is fetched from the third party when it is shown.
// ---------------------------------------------------------------------------

/** The wordings Google's guidelines allow on the button. */
export const GOOGLE_SIGN_IN_LABELS = [
  "Continue with Google",
  "Sign in with Google",
  "Sign up with Google",
] as const;
export type GoogleSignInLabel = (typeof GOOGLE_SIGN_IN_LABELS)[number];

export interface GoogleSignInButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "className" | "style"
> {
  label?: GoogleSignInLabel;
  /** Google's three themes. Left out, the button is light on a light page and dark on a dark one. */
  theme?: "light" | "dark" | "neutral";
}

/**
 * Google's standard sign-in button ("Sign in with Google branding guidelines",
 * https://developers.google.com/identity/branding-guidelines, read 2026-11-26): the colour
 * "G", Google Sans Medium 14/20, Google's fills, stroke, radius and padding. It takes no
 * class name or children on purpose: its look is Google's to decide. Only the focus ring is
 * Shoko's, drawn outside the button.
 */
export const GoogleSignInButton = forwardRef<HTMLButtonElement, GoogleSignInButtonProps>(
  function GoogleSignInButton({ label = "Continue with Google", theme, ...props }, ref) {
    return (
      // After the spread, so that nothing a caller passes can restyle the mark.
      <button
        ref={ref}
        type="button"
        {...props}
        className="google-button"
        style={undefined}
        data-google-theme={theme}
      >
        <span className="google-button-g" aria-hidden="true" />
        <span className="google-button-label">{label}</span>
      </button>
    );
  },
);
