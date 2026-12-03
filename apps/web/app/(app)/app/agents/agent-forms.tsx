"use client";

import { useState } from "react";
import { Checkbox, CodeBlock, CopyField, Notice } from "@shoko/ui";
import type { FormAction } from "@/lib/dashboard/result";
import { KEY_VAR, claudeCodeHeadlessCommand, mcpJsonHeadless } from "@/lib/connect";
import { ActionForm, SubmitButton, TextField } from "../_components/action";

export function CreateAgentForm({
  action,
  groups,
}: {
  action: FormAction<{ id: string }>;
  groups: Array<{ id: string; name: string }>;
}) {
  return (
    <ActionForm action={action} className="max-w-form space-y-5" label="Create an agent">
      {({ fieldErrors, pending }) => (
        <>
          <TextField
            name="name"
            label="Name"
            placeholder="deploy-bot"
            hint="Shown in access lists and the audit log."
            maxLength={60}
            autoComplete="off"
            required
            error={fieldErrors.name}
          />
          <TextField
            name="description"
            label="What it is for (optional)"
            placeholder="Answers support questions from the docs"
            maxLength={200}
            autoComplete="off"
            error={fieldErrors.description}
          />
          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-medium">What it can read</legend>
            {fieldErrors.groups ? (
              <p role="alert" className="text-xs font-semibold">
                Error: {fieldErrors.groups}
              </p>
            ) : null}
            <label className="flex items-center gap-3 text-sm">
              <Checkbox name="everyone" defaultChecked />
              <span>
                <span className="font-medium">Everyone</span>{" "}
                <span className="text-muted">(what every person can read)</span>
              </span>
            </label>
            {groups.map((g) => (
              <label key={g.id} className="flex items-center gap-3 text-sm">
                <Checkbox name="groupId" value={g.id} />
                <span className="font-medium">{g.name}</span>
              </label>
            ))}
          </fieldset>
          <SubmitButton pending={pending} pendingLabel="Creating">
            Create agent
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

/**
 * Creates a key and shows it exactly once, with snippets that read it from the
 * environment. Leaving the page drops it from memory; it cannot be shown again.
 */
export function NewKeyPanel({
  action,
  mcpUrl,
  disabled,
}: {
  action: FormAction<{ key: string; start: string; last4: string }>;
  mcpUrl: string;
  disabled: boolean;
}) {
  const [created, setCreated] = useState<{ key: string } | null>(null);

  if (created) {
    return (
      <div className="space-y-5 border-2 border-fg p-5">
        <div className="space-y-1">
          <h3 className="text-base font-semibold">Copy your new key now</h3>
          <p className="text-sm text-muted">
            It is shown once. Store it as {KEY_VAR} where your agent runs; never paste it into a
            chat.
          </p>
        </div>
        <CopyField value={created.key} label="New API key" copyLabel="Copy key" />
        <CodeBlock label="shell" code={`export ${KEY_VAR}="${created.key}"`} />
        <CodeBlock label="Claude Code" code={claudeCodeHeadlessCommand(mcpUrl)} />
        <CodeBlock label=".mcp.json and most clients" code={mcpJsonHeadless(mcpUrl)} />
        <button
          type="button"
          className="text-sm underline underline-offset-4"
          onClick={() => setCreated(null)}
        >
          I have stored it. Hide the key
        </button>
      </div>
    );
  }

  return (
    <ActionForm
      action={action}
      onSuccess={(data) => setCreated({ key: data.key })}
      className="flex flex-wrap items-start gap-3"
      label="Create a key"
    >
      {({ fieldErrors, pending }) => (
        <>
          <div className="min-w-field flex-1">
            <TextField
              name="name"
              id="key-name"
              label="Key label (optional)"
              placeholder="GitHub Actions"
              maxLength={60}
              autoComplete="off"
              error={fieldErrors.name}
            />
          </div>
          <SubmitButton
            pending={pending}
            className="mt-label"
            pendingLabel="Creating"
            disabled={disabled}
          >
            Create key
          </SubmitButton>
          {disabled ? (
            <Notice className="w-full" title="This agent is disabled. Its keys do not work." />
          ) : null}
        </>
      )}
    </ActionForm>
  );
}
