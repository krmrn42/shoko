"use client";

import {
  startTransition,
  useActionState,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { Button, ConfirmDialog, Field, Input, Notice, useToast, type ButtonProps } from "@shoko/ui";
import type { ActionResult, FormAction } from "@/lib/dashboard/result";

/**
 * A form bound to a server action. Submits without a page reload, keeps what was typed
 * when the server says no, shows field errors next to their fields, and announces
 * success in a toast. `method="post"`: submitted before hydration, the browser sends the
 * fields in a request body, never in the URL (#279, test/form-method.test.ts).
 */
export function ActionForm<T>({
  action,
  children,
  success,
  onSuccess,
  resetOnSuccess = false,
  className = "space-y-5",
  label,
}: {
  action: FormAction<T>;
  children: (state: { fieldErrors: Record<string, string>; pending: boolean }) => ReactNode;
  success?: string;
  onSuccess?: (data: T) => void;
  resetOnSuccess?: boolean;
  className?: string;
  /** Accessible name for the form. */
  label?: string;
}) {
  const toast = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  // Announce success from the action itself, not an effect: a successful action often
  // re-renders the page so that this very form disappears (an empty select, a redirect).
  const [state, formAction, pending] = useActionState<ActionResult<T> | null, FormData>(
    async (previous, form) => {
      const result = await action(previous, form);
      if (result.ok) {
        if (success ?? result.message) toast(success ?? result.message!);
        if (resetOnSuccess) formRef.current?.reset();
        onSuccess?.(result.data);
      }
      return result;
    },
    null,
  );

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => formAction(form));
  };

  const fieldErrors = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  return (
    <form
      ref={formRef}
      method="post"
      onSubmit={onSubmit}
      className={className}
      aria-label={label}
      noValidate
    >
      {state && !state.ok && !state.fieldErrors ? (
        <Notice tone="error" title={state.error} />
      ) : null}
      {children({ fieldErrors, pending })}
    </form>
  );
}

/** A labelled text input wired to `fieldErrors`. */
export function TextField({
  name,
  label,
  hint,
  error,
  ...props
}: {
  name: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "name">) {
  const id = props.id ?? `f-${name}`;
  return (
    <Field label={label} htmlFor={id} hint={hint} error={error}>
      <Input
        id={id}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        {...props}
      />
    </Field>
  );
}

export function SubmitButton({
  pending,
  children,
  pendingLabel,
  ...props
}: ButtonProps & { pending: boolean; pendingLabel?: string }) {
  return (
    <Button type="submit" variant="primary" {...props} disabled={pending || props.disabled}>
      {pending ? (pendingLabel ?? "Saving") : children}
    </Button>
  );
}

/**
 * A button that runs a bound server action, optionally after a confirmation dialog that
 * states the consequence.
 */
export function ActionButton<T>({
  action,
  children,
  pendingLabel = "Working",
  success,
  confirm,
  onSuccess,
  ...buttonProps
}: Omit<ButtonProps, "onClick" | "action"> & {
  action: () => Promise<ActionResult<T>>;
  pendingLabel?: string;
  success?: string;
  confirm?: { title: string; description: ReactNode; confirmLabel: string; body?: ReactNode };
  onSuccess?: (data: T) => void;
}) {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [asking, setAsking] = useState(false);

  const run = () => {
    setPending(true);
    startTransition(async () => {
      const result = await action();
      setPending(false);
      setAsking(false);
      if (result.ok) {
        if (success ?? result.message) toast(success ?? result.message!);
        onSuccess?.(result.data);
      } else toast(result.error, "error");
    });
  };

  return (
    <>
      <Button
        {...buttonProps}
        disabled={pending || buttonProps.disabled}
        onClick={() => (confirm ? setAsking(true) : run())}
      >
        {pending && !confirm ? pendingLabel : children}
      </Button>
      {confirm ? (
        <ConfirmDialog
          open={asking}
          onClose={() => setAsking(false)}
          onConfirm={run}
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.confirmLabel}
          pending={pending}
        >
          {confirm.body}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
