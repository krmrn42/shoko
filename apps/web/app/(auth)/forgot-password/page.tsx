import Link from "next/link";
import { AuthFrame } from "@shoko/ui";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <AuthFrame title="Reset password" footer={<Link href="/sign-in">Back to sign in</Link>}>
      <ForgotPasswordForm />
    </AuthFrame>
  );
}
