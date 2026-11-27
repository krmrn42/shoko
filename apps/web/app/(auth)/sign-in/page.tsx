import Link from "next/link";
import { AuthFrame, Notice } from "@shoko/ui";
import { safeNext } from "@/lib/auth";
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
  const query = toQueryString(params);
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
      <SignInForm next={next} />
      <p className="text-sm">
        <Link href="/forgot-password">Forgot password?</Link>
      </p>
    </AuthFrame>
  );
}
