"use client";

import { useState } from "react";
import { CopyField, Field, Select } from "@shoko/ui";
import type { FormAction } from "@/lib/dashboard/result";
import { ActionForm, SubmitButton, TextField } from "../_components/action";

const ROLE_HELP: Record<string, string> = {
  member: "Reads the libraries their groups can read.",
  admin: "Reads every library and manages libraries, people, groups and agents.",
  owner: "Everything an admin can do, plus deleting the organization.",
};

export function InviteForm({
  action,
  canInviteOwner,
}: {
  action: FormAction<{ email: string; link: string; emailed: boolean }>;
  canInviteOwner: boolean;
}) {
  const [sent, setSent] = useState<{ email: string; link: string; emailed: boolean } | null>(null);
  const [role, setRole] = useState("member");
  return (
    <div className="space-y-5">
      <ActionForm
        action={action}
        resetOnSuccess
        onSuccess={(data) => setSent(data)}
        className="grid max-w-2xl gap-4 sm:grid-cols-[1fr_10rem_auto] sm:items-start"
        label="Invite someone"
      >
        {({ fieldErrors, pending }) => (
          <>
            <TextField
              name="email"
              id="invite-email"
              type="email"
              label="Email"
              autoComplete="off"
              placeholder="name@company.com"
              required
              error={fieldErrors.email}
            />
            <Field label="Role" htmlFor="invite-role" error={fieldErrors.role}>
              <Select
                id="invite-role"
                name="role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
                {canInviteOwner ? <option value="owner">Owner</option> : null}
              </Select>
            </Field>
            <div className="order-1 sm:order-none sm:pt-7">
              <SubmitButton pending={pending} pendingLabel="Inviting" className="w-full sm:w-auto">
                Invite
              </SubmitButton>
            </div>
            <p className="text-xs text-muted sm:col-span-3">{ROLE_HELP[role]}</p>
          </>
        )}
      </ActionForm>
      {sent ? (
        <div className="max-w-2xl space-y-2 border-2 border-fg p-4" role="status">
          <p className="text-sm font-semibold">Invitation ready for {sent.email}</p>
          <p className="text-sm text-muted">
            {sent.emailed
              ? "We emailed them this link. You can also send it yourself."
              : "We did not email it: too many invitations went out recently, or the email failed. Send them this link yourself."}{" "}
            It works for 7 days, and only for that email address.
          </p>
          <CopyField value={sent.link} label={`Invitation link for ${sent.email}`} />
        </div>
      ) : null}
    </div>
  );
}

export function RoleForm({
  action,
  current,
  canSetOwner,
}: {
  action: FormAction;
  current: string;
  canSetOwner: boolean;
}) {
  const [role, setRole] = useState(current);
  return (
    <ActionForm action={action} className="flex flex-wrap items-start gap-3" label="Change role">
      {({ fieldErrors, pending }) => (
        <>
          <div className="min-w-56 flex-1">
            <Field
              label="Role"
              htmlFor="member-role"
              hint={ROLE_HELP[role]}
              error={fieldErrors.role}
            >
              <Select
                id="member-role"
                name="role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
                <option value="owner" disabled={!canSetOwner && current !== "owner"}>
                  Owner
                </option>
              </Select>
            </Field>
          </div>
          <SubmitButton
            pending={pending}
            variant="secondary"
            className="mt-7"
            disabled={role === current}
          >
            Change role
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}
