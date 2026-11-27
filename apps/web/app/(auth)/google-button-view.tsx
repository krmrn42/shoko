import { GoogleSignInButton, Notice } from "@shoko/ui";

/**
 * What "Continue with Google" looks like in each of its states; `GoogleButton` owns the
 * behaviour. The button is Google's (D21a, issue #86): it spans the form like the fields
 * under it, up to Google's 400px, and its words never change. While the browser is on its way
 * to Google it is disabled, drawn as Google draws a disabled button, and "Going to Google" is
 * said in the gap under it: that line is laid over the gap, so nothing on the page moves when
 * it appears.
 */
export function GoogleButtonView({
  pending,
  error,
  onClick,
}: {
  pending: boolean;
  error: string | null;
  onClick: () => void;
}) {
  return (
    <div className="space-y-5">
      {error ? <Notice tone="error" title={error} /> : null}
      <div className="relative flex justify-center">
        <GoogleSignInButton fill onClick={onClick} disabled={pending} aria-busy={pending} />
        <p
          role="status"
          className="absolute inset-x-0 top-full mt-px text-center text-xs leading-4 text-muted"
        >
          {pending ? "Going to Google" : null}
        </p>
      </div>
      <div className="flex items-center gap-3 text-xs text-muted" role="separator">
        <span className="h-px flex-1 border-t border-line" />
        or
        <span className="h-px flex-1 border-t border-line" />
      </div>
    </div>
  );
}
