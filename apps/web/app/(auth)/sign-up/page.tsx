import Link from "next/link";
import { AuthFrame } from "@shoko/ui";
import { pickSignupSource } from "@shoko/auth/signup-source";
import { safeNext } from "@/lib/auth";
import { first, toQueryString } from "@/lib/oauth";
import { SignUpForm } from "./sign-up-form";

export const metadata = { title: "Create account" };

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const query = toQueryString(params);
  return (
    <AuthFrame
      title="Create account"
      footer={
        <>
          Have an account? <Link href={`/sign-in${query ? `?${query}` : ""}`}>Sign in</Link>
        </>
      }
    >
      <SignUpForm
        next={safeNext(first(params.next))}
        oauth={Boolean(first(params.client_id))}
        source={pickSignupSource(first(params.ref), first(params.utm_source))}
      />
    </AuthFrame>
  );
}
