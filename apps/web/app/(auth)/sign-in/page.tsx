import Link from "next/link";
import { getConfig } from "@shoko/config";
import { AuthFrame, Notice } from "@shoko/ui";
import { safeNext } from "@/lib/auth";
import { googleSignInError, withoutGoogleError } from "@/lib/google-sign-in";
import { first, toQueryString } from "@/lib/oauth";
import { GoogleButton } from "../google-button";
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
  const googleError = googleSignInError(first(params.error));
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
      {googleError ? (
        <Notice tone="error" title={googleError.title}>
          {googleError.detail}
        </Notice>
      ) : null}
      {getConfig().google ? <GoogleButton next={next} /> : null}
      <SignInForm next={next} />
      <p className="text-sm">
        <Link href="/forgot-password">Forgot password?</Link>
      </p>
    </AuthFrame>
  );
}
