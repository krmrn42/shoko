import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthFrame, Notice, buttonClass, cn } from "@shoko/ui";
import { getSession } from "@/lib/auth";
import { authErrorFor } from "@/lib/auth-error";
import { first } from "@/lib/oauth";

export const metadata = { title: "That did not work", robots: { index: false } };

/**
 * Where Better Auth sends a browser with an error it has no better place for (see
 * `lib/auth-error.ts`). An error of the sign-in provider's callback goes on to the sign-in
 * page. An error of the authorization server is about an application that asked to connect:
 * it is shown here, to a signed-in person too, and never passed over in silence.
 */
export default async function AuthErrorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const error = authErrorFor(first((await searchParams).error));
  if (error.kind === "sign-in") redirect(`/sign-in?error=${encodeURIComponent(error.code)}`);
  const session = await getSession();
  return (
    <AuthFrame
      title={
        error.kind === "application" ? "Could not connect the application" : "That did not work"
      }
    >
      <Notice tone="error" title={error.title}>
        {error.detail}
      </Notice>
      {session ? (
        <Link href="/app/connect" className={cn(buttonClass("primary"), "w-full")}>
          Go to Connect in the dashboard
        </Link>
      ) : (
        <Link href="/sign-in" className={cn(buttonClass("primary"), "w-full")}>
          Sign in
        </Link>
      )}
    </AuthFrame>
  );
}
