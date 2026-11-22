import Link from "next/link";
import { getAuth, resetTokenState } from "@shoko/auth";
import { AuthFrame } from "@shoko/ui";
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
    <AuthFrame title="Choose a new password">
      <ResetPasswordForm token={token} next={next} />
    </AuthFrame>
  );
}
