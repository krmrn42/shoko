import Link from "next/link";
import { readVerificationLink } from "@shoko/auth";
import { getConfig } from "@shoko/config";
import { AuthFrame, Notice, buttonClass, cn } from "@shoko/ui";
import { safeNext } from "@/lib/auth";
import { first } from "@/lib/oauth";
import { ChoosePasswordForm } from "./choose-password-form";

// The verification token is in the URL: never send it on as a referrer (proxy.ts also sends
// Referrer-Policy: no-referrer for every URL carrying a token).
export const metadata = { title: "Choose your password", referrer: "no-referrer" };

/**
 * Third security review F1/F2 and its re-check R5. A verification link opened in a browser
 * other than the one that signed up lands here: the password on an unverified account may be
 * someone else's, so whoever holds the inbox chooses theirs. Opening this page creates
 * nothing (mail scanners and link previews fetch it too); the form posts the link's token
 * with the new password, which verifies the address and signs in.
 */
export default async function ChoosePasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const token = first(params.token);
  const next = safeNext(first(params.next));
  const link = await readVerificationLink(getConfig().auth.secret, token);
  if (link.state !== "valid" || !token) {
    return (
      <AuthFrame title="Choose your password" footer={<Link href="/sign-in">Back to sign in</Link>}>
        <div className="space-y-5">
          <Notice
            tone="error"
            title={link.state === "expired" ? "This link has expired." : "This link is not valid."}
          >
            Verification links work for 24 hours. Sign up again, or ask for a new link from the
            sign-in page.
          </Notice>
          <Link href="/sign-in" className={cn(buttonClass("primary"), "w-full")}>
            Sign in
          </Link>
        </div>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title="Choose your password">
      <Notice title="One more step on this device">
        <p className="mt-1">
          This link was opened in a different browser or device from the one that created the
          account, so we cannot tell who chose its password. Choose your password for {link.email}{" "}
          here: that verifies the address and signs you in.
        </p>
      </Notice>
      <ChoosePasswordForm token={token} next={next} />
    </AuthFrame>
  );
}
