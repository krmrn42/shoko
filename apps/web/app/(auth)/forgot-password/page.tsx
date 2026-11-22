import Link from "next/link";
import { AuthFrame, Notice } from "@shoko/ui";
import { first } from "@/lib/oauth";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata = { title: "Reset password" };

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // N1: the verification link of an address that was signed up more than once before it
  // was verified lands here: whoever signed up last chose the password, so it is not
  // trusted; the inbox owner chooses one with a reset link, which also verifies the address.
  const repeated = first((await searchParams).reason) === "repeated-sign-up";
  return (
    <AuthFrame
      title={repeated ? "Choose your password" : "Reset password"}
      footer={<Link href="/sign-in">Back to sign in</Link>}
    >
      {repeated ? (
        <Notice title="This address was signed up more than once">
          <p className="mt-1">
            Someone signed up with this email address again before it was verified, so we cannot
            tell whose password was chosen last. Enter the address to get a link for choosing your
            password; opening it also verifies the address.
          </p>
        </Notice>
      ) : null}
      <ForgotPasswordForm />
    </AuthFrame>
  );
}
