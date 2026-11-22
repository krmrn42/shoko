/**
 * Adding a library checks the source with the connector's own `validate` (D4), so a wrong
 * token or an unreachable repository is refused at creation with the connector's message.
 * The real GitHub connector runs here against a recorded HTTP exchange (no network).
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { ConnectorError, createConnector, type SourceType } from "@shoko/connectors";
import { schema } from "@shoko/db";
import { ActionError, ValidationError } from "../lib/dashboard/context";
import { createLibrary, replaceCredential } from "../lib/dashboard/libraries";
import { setupDashboardTest } from "./helpers";

const h = await setupDashboardTest();
afterAll(() => h.t.close());

/** The production validator, with GitHub's API answered by `respond`. */
function githubValidator(respond: (url: string, init?: RequestInit) => Response) {
  const calls: string[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    return respond(url, init);
  };
  return {
    calls,
    validate: async (
      type: SourceType,
      source: { config: Record<string, unknown>; credential: string | null },
    ) => {
      await createConnector(type, { fetch, sleep: async () => undefined }).validate(source);
    },
  };
}

async function libraries(orgId: string) {
  return h.db.select().from(schema.libraries).where(eq(schema.libraries.organizationId, orgId));
}

describe("source validation on create", () => {
  it("refuses a public repository that does not exist, with the connector's message", async () => {
    const owner = await h.signUp("Val");
    const v = githubValidator(() => Response.json({ message: "Not Found" }, { status: 404 }));
    const ctx = { ...h.ctxFor(owner), validateSource: v.validate };
    const err = await createLibrary(ctx, {
      sourceType: "github_public",
      values: { repo: "octo/missing" },
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ActionError);
    expect((err as Error).message).toMatch(/octo\/missing/);
    expect(v.calls.some((u) => u.includes("/repos/octo/missing"))).toBe(true);
    expect(await libraries(owner.organizationId)).toHaveLength(0);
    expect(h.jobs.enqueueSync).not.toHaveBeenCalled();
  });

  it("puts a rejected token on the token field and stores nothing", async () => {
    const owner = await h.signUp("Tok");
    const v = githubValidator(() => Response.json({ message: "Bad credentials" }, { status: 401 }));
    const ctx = { ...h.ctxFor(owner), validateSource: v.validate };
    const err = await createLibrary(ctx, {
      sourceType: "github",
      values: { repo: "octo/private" },
      credential: "github_pat_wrong",
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).fieldErrors.credential).toBeTruthy();
    expect((err as ValidationError).fieldErrors.credential).not.toContain("github_pat_wrong");
    expect(await libraries(owner.organizationId)).toHaveLength(0);
  });

  it("creates the library when validation passes, and checks a replacement token too", async () => {
    const owner = await h.signUp("Ok");
    const validate = vi.fn(async () => undefined);
    const ctx = { ...h.ctxFor(owner), validateSource: validate };
    const { id } = await createLibrary(ctx, {
      sourceType: "github",
      values: { repo: "octo/private" },
      credential: "github_pat_good",
    });
    expect(validate).toHaveBeenCalledWith("github", {
      config: { repo: "octo/private" },
      credential: "github_pat_good",
    });
    expect(await libraries(owner.organizationId)).toHaveLength(1);

    validate.mockRejectedValueOnce(new ConnectorError("auth", "GitHub rejected the token."));
    await expect(replaceCredential(ctx, id, "github_pat_revoked")).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("says plainly when the source cannot be reached", async () => {
    const owner = await h.signUp("Net");
    const ctx = {
      ...h.ctxFor(owner),
      validateSource: async () => {
        throw new TypeError("fetch failed");
      },
    };
    await expect(
      createLibrary(ctx, { sourceType: "github_public", values: { repo: "octo/x" } }),
    ).rejects.toThrow(/could not reach the source/);
  });
});
