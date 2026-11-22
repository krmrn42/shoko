import Link from "next/link";
import { AuthFrame } from "@shoko/ui";
import { safeNext } from "@/lib/auth";
import { SignUpForm } from "./sign-up-form";

export const metadata = { title: "Create account" };

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams(params).toString();
  return (
    <AuthFrame
      title="Create account"
      footer={
        <>
          Have an account? <Link href={`/sign-in${query ? `?${query}` : ""}`}>Sign in</Link>
        </>
      }
    >
      <SignUpForm next={safeNext(params.next)} />
    </AuthFrame>
  );
}
