import { AuthFrame } from "@shoko/ui";
import { SignOutButton } from "./sign-out-button";

export const metadata = { title: "Sign out" };

export default function SignOutPage() {
  return (
    <AuthFrame title="Sign out">
      <p className="text-sm text-muted">Connected AI clients keep working until you revoke them.</p>
      <SignOutButton variant="primary" className="w-full" />
    </AuthFrame>
  );
}
