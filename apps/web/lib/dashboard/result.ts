/** What every dashboard server action returns to the browser. */
export type ActionResult<T = void> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

export type FormAction<T = void> = (
  previous: ActionResult<T> | null,
  form: FormData,
) => Promise<ActionResult<T>>;
