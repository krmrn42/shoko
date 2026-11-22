import { EmptyState, PageHeader } from "@shoko/ui";

/** Placeholder body for sections the dashboard agent (phase 3c) builds. */
export function Placeholder({ title, description }: { title: string; description: string }) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <EmptyState
        title="Not built yet"
        description="This section arrives in the dashboard phase."
      />
    </>
  );
}
