import Link from "next/link";
import { redirect } from "next/navigation";
import { getConfig } from "@shoko/config";
import { AuthFrame, Notice } from "@shoko/ui";
import { getSession, safeNext } from "@/lib/auth";
import { googleSignInError, withoutGoogleError } from "@/lib/google-sign-in";
import { first, toQueryString } from "@/lib/oauth";
import { signInNotice } from "@/lib/sign-in-notice";
import { SignInForm } from "./sign-in-form";

export const metadata = { title: "Sign in" };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const next = safeNext(first(params.next));
  // Keep the OAuth authorization query when moving between sign-in and sign-up.
  const query = toQueryString(withoutGoogleError(params));
  // An error link opened by someone who is signed in (a provider callback opened a second
  // time, say): they are where they wanted to be already.
  if (first(params.error) && (await getSession())) redirect(next);
  const google = Boolean(getConfig().google);
  const googleError = googleSignInError(first(params.error), google);
  const notice = signInNotice(first(params.notice));
  return (
    <AuthFrame
      title="Sign in"
      footer={
        <>
          No account? <Link href={`/sign-up${query ? `?${query}` : ""}`}>Create one</Link>
        </>
      }
    >
      {first(params.deleted) === "1" ? (
        <Notice title="Your account is deleted">
          <p className="mt-1">
            You are signed out. Organizations you were the only member of are being deleted with
            their search indexes.
          </p>
        </Notice>
      ) : null}
      {notice ? <Notice title={notice.title}>{notice.detail}</Notice> : null}
      <SignInForm next={next} google={google} refusal={googleError} />
      <p className="text-sm">
        <Link href="/forgot-password">Forgot password?</Link>
      </p>
    </AuthFrame>
  );
}
