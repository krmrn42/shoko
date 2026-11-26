import Link from "next/link";
import { getConfig } from "@shoko/config";
import { AuthFrame, Notice } from "@shoko/ui";
import { pickSignupSource } from "@shoko/auth/signup-source";
import { safeNext } from "@/lib/auth";
import { googleSignInError, withoutGoogleError } from "@/lib/google-sign-in";
import { first, toQueryString } from "@/lib/oauth";
import { GoogleButton } from "../google-button";
import { SignUpForm } from "./sign-up-form";

export const metadata = { title: "Create account" };

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const query = toQueryString(withoutGoogleError(params));
  const next = safeNext(first(params.next));
  const googleError = googleSignInError(first(params.error));
  return (
    <AuthFrame
      title="Create account"
      footer={
        <>
          Have an account? <Link href={`/sign-in${query ? `?${query}` : ""}`}>Sign in</Link>
        </>
      }
    >
      {googleError ? (
        <Notice tone="error" title={googleError.title}>
          {googleError.detail}
        </Notice>
      ) : null}
      {getConfig().google ? <GoogleButton next={next} /> : null}
      <SignUpForm
        next={next}
        oauth={Boolean(first(params.client_id))}
        source={pickSignupSource(first(params.ref), first(params.utm_source))}
      />
    </AuthFrame>
  );
}
