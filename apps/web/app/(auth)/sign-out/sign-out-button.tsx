"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, type ButtonProps } from "@shoko/ui";

export function SignOutButton(props: Omit<ButtonProps, "onClick">) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  return (
    <Button
      {...props}
      disabled={pending}
      onClick={async () => {
        setPending(true);
        await authClient.signOut();
        router.replace("/sign-in");
        router.refresh();
      }}
    >
      {pending ? "Signing out" : "Sign out"}
    </Button>
  );
}
