import { Badge, type BadgeVariant } from "@shoko/ui";

type Status = "pending" | "syncing" | "ready" | "error" | "paused" | "deleting";

/**
 * One word for a library's state. Solid (inverted) means look at it; outline is normal;
 * dashed is waiting or inactive. Never colour.
 */
export function libraryStatus(
  status: Status,
  activeRun: "queued" | "running" | null,
  lastError: string | null,
): { label: string; variant: BadgeVariant } {
  if (status === "deleting") return { label: "Deleting", variant: "muted" };
  if (status === "error") return { label: "Error", variant: "solid" };
  if (status === "syncing" || activeRun === "running")
    return { label: "Syncing", variant: "solid" };
  if (status === "pending" || activeRun === "queued") {
    return lastError
      ? { label: "Not queued", variant: "solid" }
      : { label: "Queued", variant: "muted" };
  }
  if (status === "paused") return { label: "Paused", variant: "muted" };
  return { label: "Ready", variant: "outline" };
}

export function LibraryStatus(props: {
  status: Status;
  activeRun: "queued" | "running" | null;
  lastError: string | null;
}) {
  const { label, variant } = libraryStatus(props.status, props.activeRun, props.lastError);
  return <Badge variant={variant}>{label}</Badge>;
}
