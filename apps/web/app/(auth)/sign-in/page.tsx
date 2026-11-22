import Link from "next/link";
import { AuthFrame } from "@shoko/ui";
import { safeNext } from "@/lib/auth";
import { SignInForm } from "./sign-in-form";

export const metadata = { title: "Sign in" };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const params = await searchParams;
  const next = safeNext(params.next);
  // Keep the OAuth authorization query when moving between sign-in and sign-up.
  const query = new URLSearchParams(params).toString();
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
    </AuthFrame>
  );
}
