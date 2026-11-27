import { forwardRef, type ButtonHTMLAttributes } from "react";

// ---------------------------------------------------------------------------
// Third-party marks (D21a)
//
// A third party's mark or button is drawn as its owner's brand guidelines require, not in
// Shoko's black and white. Each lives here with its styles in ../third-party.css and its
// assets in ../third-party/, so nothing is fetched from the third party when it is shown.
// ---------------------------------------------------------------------------

/** The wordings Google's guidelines name for the button; Shoko uses no other. */
export const GOOGLE_SIGN_IN_LABELS = [
  "Continue with Google",
  "Sign in with Google",
  "Sign up with Google",
] as const;
export type GoogleSignInLabel = (typeof GOOGLE_SIGN_IN_LABELS)[number];

export interface GoogleSignInButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "className" | "style" | "type" | "aria-label" | "aria-labelledby"
> {
  label?: GoogleSignInLabel;
  /** Google's three themes. Left out, the button is light on a light page and dark on a dark one. */
  theme?: "light" | "dark" | "neutral";
  /** As wide as the place it stands in, up to Google's 400px; otherwise as wide as its content. */
  fill?: boolean;
}

/**
 * Google's sign-in button, built to "Sign in with Google branding guidelines"
 * (https://developers.google.com/identity/branding-guidelines, read 2026-11-26): the colour
 * "G", Google Sans Medium 14/20, Google's fills, stroke, radius and padding from the page's
 * written specification; the wide layout and the hovered, focused, pressed and disabled
 * states from the page's own HTML and CSS snippet. Its look and its name are Google's to
 * decide: it takes no class name, style, children, type or `aria-label`. Only the focus ring
 * is Shoko's, drawn outside the button.
 */
export const GoogleSignInButton = forwardRef<HTMLButtonElement, GoogleSignInButtonProps>(
  function GoogleSignInButton({ label = "Continue with Google", theme, fill, ...props }, ref) {
    return (
      <button
        ref={ref}
        {...props}
        // After the spread, so that nothing a caller passes can restyle, rename or retype it.
        type="button"
        className="google-button"
        style={undefined}
        aria-label={undefined}
        aria-labelledby={undefined}
        data-google-theme={theme}
        data-google-width={fill ? "fill" : undefined}
      >
        <span className="google-button-state" />
        <span className="google-button-content">
          <span className="google-button-g" aria-hidden="true" />
          <span className="google-button-label">{label}</span>
        </span>
      </button>
    );
  },
);
