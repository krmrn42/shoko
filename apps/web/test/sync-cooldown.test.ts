/** Security review H2: "Sync now" had no cooldown. */
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@shoko/db";
import { createLibrary, getLibrary, syncNow } from "../lib/dashboard/libraries";
import { setupDashboardTest } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeAll(async () => {
  h = await setupDashboardTest();
});
beforeEach(() => h.jobs.enqueueSync.mockClear());

const ago = async (libraryId: string, minutes: number) =>
  h.db
    .update(schema.libraries)
    .set({ manualSyncAt: new Date(Date.now() - minutes * 60_000) })
    .where(eq(schema.libraries.id, libraryId));

describe("manual sync cooldown", () => {
  it("free plan: once an hour per library, enforced on the server and shown", async () => {
    const u = await h.signUp("Cool");
    const ctx = h.ctxFor(u);
    const lib = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "a",
    });
    h.jobs.enqueueSync.mockClear();

    await syncNow(ctx, lib.id);
    await expect(syncNow(ctx, lib.id)).rejects.toThrow(
      /once an hour on the free plan\. Next possible at \d\d:\d\d UTC/,
    );
    expect(h.jobs.enqueueSync).toHaveBeenCalledTimes(1);
    const next = (await getLibrary(ctx, lib.id))!.nextManualSyncAt!;
    expect(next.getTime() - Date.now()).toBeGreaterThan(59 * 60_000);

    await ago(lib.id, 59);
    await expect(syncNow(ctx, lib.id)).rejects.toThrow(/once an hour/);
    await ago(lib.id, 61);
    await syncNow(ctx, lib.id);
    expect(h.jobs.enqueueSync).toHaveBeenCalledTimes(2);
  });

  it("two clicks at once queue one sync", async () => {
    const u = await h.signUp("Race");
    const ctx = h.ctxFor(u);
    const lib = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "b",
    });
    h.jobs.enqueueSync.mockClear();
    const results = await Promise.allSettled([syncNow(ctx, lib.id), syncNow(ctx, lib.id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(h.jobs.enqueueSync).toHaveBeenCalledTimes(1);
  });

  it("paid plan: every 5 minutes", async () => {
    const u = await h.signUp("Paid");
    const ctx = h.ctxFor(u);
    await h.db
      .insert(schema.subscriptions)
      .values({ organizationId: u.organizationId, plan: "paid", state: "active" });
    const lib = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "c",
    });
    await syncNow(ctx, lib.id);
    await expect(syncNow(ctx, lib.id)).rejects.toThrow(/every 5 minutes/);
    await ago(lib.id, 6);
    await expect(syncNow(ctx, lib.id)).resolves.toBeUndefined();
  });

  it("a queue failure gives the slot back", async () => {
    const u = await h.signUp("Queue");
    const ctx = h.ctxFor(u);
    const lib = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "d",
    });
    h.jobs.enqueueSync.mockRejectedValueOnce(new Error("down"));
    await expect(syncNow(ctx, lib.id)).rejects.toThrow(/could not be queued/);
    await expect(syncNow(ctx, lib.id)).resolves.toBeUndefined();
  });
});
