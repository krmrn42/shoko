import Link from "next/link";
import { VERIFY_ELSEWHERE_REASON, getAuth, resetTokenState } from "@shoko/auth";
import { AuthFrame, Notice } from "@shoko/ui";
import { safeNext } from "@/lib/auth";
import { first } from "@/lib/oauth";
import { ResetPasswordForm, TokenRefused } from "./reset-password-form";

// The token is in the URL: never send it on as a referrer.
export const metadata = { title: "Reset password", referrer: "no-referrer" };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const token = first(params.token);
  // F1: a verification link opened in a browser other than the one that signed up lands here
  // with a fresh token: the password of an unverified account may be someone else's, so the
  // person who holds the inbox chooses theirs, which verifies the address and signs them in.
  const elsewhere = first(params.reason) === VERIFY_ELSEWHERE_REASON;
  const next = safeNext(first(params.next));
  const state = await resetTokenState(getAuth(), token);
  if (state !== "valid" || !token) {
    return (
      <AuthFrame title="Reset password" footer={<Link href="/sign-in">Back to sign in</Link>}>
        <TokenRefused expired={state === "expired"} />
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title={elsewhere ? "Choose your password" : "Choose a new password"}>
      {elsewhere ? (
        <Notice title="One more step on this device">
          <p className="mt-1">
            This link was opened in a different browser or device from the one that created the
            account, so we cannot tell who chose its password. Choose your password here: that
            verifies your address and signs you in.
          </p>
        </Notice>
      ) : null}
      <ResetPasswordForm token={token} next={next} />
    </AuthFrame>
  );
}
