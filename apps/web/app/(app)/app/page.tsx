import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader, Steps, buttonClass, type StepItem } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { onboardingState } from "@/lib/dashboard/overview";
import { AutoRefresh } from "./_components/auto-refresh";
import { libraryStatus } from "./_components/status";

export const metadata = { title: "Get started" };

/** First run: add a library, let it sync, connect an agent. Gone once all three are done. */
export default async function GetStarted() {
  const ctx = await getDashboardContext("/app");
  const s = await onboardingState(ctx);
  if (s.done) redirect("/app/libraries");
  // Members cannot add libraries; their first job is connecting their own client.
  if (!s.canManage) redirect(s.connected ? "/app/libraries" : "/app/connect");

  const lib = s.firstLibrary;
  const syncState = lib ? libraryStatus(lib.status, null, null).label.toLowerCase() : null;

  const steps: StepItem[] = [
    {
      title: "Add a library",
      description: "A GitHub repository, or your Notion, Linear, Jira or Confluence.",
      state: s.added ? "done" : "current",
      action: (
        <Link href="/app/libraries/new" className={buttonClass("primary")}>
          Add a library
        </Link>
      ),
    },
    {
      title: "Let it sync",
      description: lib ? (
        s.synced ? (
          <>
            <Link href={`/app/libraries/${lib.id}`}>{lib.name}</Link> is indexed.
          </>
        ) : (
          <>
            Shoko is reading <Link href={`/app/libraries/${lib.id}`}>{lib.name}</Link> ({syncState}
            ). You can leave this page.
          </>
        )
      ) : (
        "Shoko reads the source and builds a search index. Usually a few minutes."
      ),
      state: s.synced ? "done" : s.added ? "current" : "todo",
      action: lib ? (
        <Link href={`/app/libraries/${lib.id}`} className={buttonClass("secondary")}>
          See progress
        </Link>
      ) : undefined,
    },
    {
      title: "Connect your agent",
      description:
        s.added && !s.synced ? (
          <>
            Give your agent one link. You can <Link href="/app/connect">do this now</Link>; it can
            search once the sync finishes.
          </>
        ) : (
          "Give your agent one link. Claude, ChatGPT, Cursor, VS Code and others."
        ),
      state: s.connected ? "done" : s.synced ? "current" : "todo",
      action: (
        <Link href="/app/connect" className={buttonClass("primary")}>
          Connect your agent
        </Link>
      ),
    },
  ];

  return (
    <>
      <AutoRefresh active={s.added && !s.synced} />
      <PageHeader
        title="Get started"
        description="Three steps. This page goes away when they are done."
      />
      <Steps items={steps} label="Setup steps" />
    </>
  );
}
