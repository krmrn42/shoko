import Link from "next/link";
import { AuthFrame } from "@shoko/ui";
import { safeNext } from "@/lib/auth";
import { first, toQueryString } from "@/lib/oauth";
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
  const query = toQueryString(params);
  return (
    <AuthFrame
      title="Sign in"
      footer={
        <>
          No account? <Link href={`/sign-up${query ? `?${query}` : ""}`}>Create one</Link>
        </>
      }
    >
      <SignInForm next={next} />
      <p className="text-sm">
        <Link href="/forgot-password">Forgot password?</Link>
      </p>
    </AuthFrame>
  );
}
