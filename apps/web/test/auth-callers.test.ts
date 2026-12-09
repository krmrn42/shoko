// @vitest-environment jsdom
/**
 * The controls that call the auth client and then carry on: sign out, accept and decline an
 * invitation, the consent page's organization picker and Allow (issue #98; third to fifth
 * reviews of PR #94). The rule they keep (kb/dev-guide.md): never stay busy, never report a
 * success they did not get, and never state a failure they did not confirm.
 *
 * Nothing the server says is written by hand here. The real components run in a DOM with
 * the real client, and every request goes to Better Auth's real handler over Postgres, as
 * the browser of a signed-in person. What the test controls is the wire: a request can fail
 * to arrive, be answered 500 in the server's place, or be carried out and its answer lost.
 * What the server then holds is read back from it (the session, the invitation row, the
 * stored consent), not assumed. (An earlier version faked `get-invitation` answering
 * `{ status: "accepted" }`, which the real endpoint never does, and hid a dead branch.)
 */
import { createHash, randomBytes } from "node:crypto";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { invitationState, type InvitationState } from "../lib/invitation-state";
import { setupDashboardTest, WEB } from "./helpers";
import { recordNavigations, type Navigations } from "./page-navigation";

// The server runs in this process too, and the DOM environment has put the page's own
// `URL`, `TextEncoder` and typed arrays in place of Node's. Server code compares them with
// Node's (`fileURLToPath`, key material in `jose`), so Node's are put back before anything
// is imported. The page's code here uses none of them in a way that differs.
vi.hoisted(() => {
  const node = process.getBuiltinModule;
  const { URL, URLSearchParams } = node("node:url");
  const { TextDecoder, TextEncoder } = node("node:util");
  // Node's own typed array is the one `Buffer` extends.
  const NodeUint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  Object.assign(globalThis, {
    URL,
    URLSearchParams,
    TextDecoder,
    TextEncoder,
    Uint8Array: NodeUint8Array,
    ArrayBuffer: new NodeUint8Array(0).buffer.constructor,
  });
  // Modules have page addresses here, not file ones: the database package is told where
  // its migrations are instead of working it out from its own address.
  process.env.MIGRATIONS_DIR ??= `${process.cwd()}/packages/db/migrations`;
});
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const { SignOutButton } = await import("../app/(auth)/sign-out/sign-out-button");
const {
  ALREADY_ACCEPTED,
  ALREADY_DECLINED,
  INVITATION_CLOSED,
  InvitationActions,
  JOINED_NOT_OPENED,
} = await import("../app/(auth)/accept-invitation/[id]/invitation-actions");
const { OrganizationPicker, SWITCH_UNCONFIRMED } =
  await import("../app/(auth)/consent/organization-picker");
const { ConsentForm, ORGANIZATION_CHANGED, ORGANIZATION_NOW_SHOWN } =
  await import("../app/(auth)/consent/consent-form");
const { SignInForm } = await import("../app/(auth)/sign-in/sign-in-form");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Harness = Awaited<ReturnType<typeof setupDashboardTest>>;
type Person = Awaited<ReturnType<Harness["signUp"]>>;
let h: Harness;

// --- The wire between the page and the server -----------------------------------------

/** What happens to a request on its way, by path. Anything not named passes. */
type Fate =
  | "passes"
  /** The server never sees it; the browser's fetch rejects. */
  | "never arrives"
  /** The server never sees it; something in front answers 500 with its own text. */
  | "answered 500 in its place"
  /** The server carries it out; the connection drops before the answer. */
  | "carried out, answer lost"
  /** The server carries it out; the front end answers 502 instead. */
  | "carried out, answered 502"
  /** Waits until `release()` is called, then passes. */
  | "held"
  /** The request is thrown out before it is sent, and not as a network failure. */
  | "thrown";
let fates: Record<string, Fate>;
let requests: string[];
/** What the server answered with JSON, by path, in order. */
let answers: Array<{ path: string; body: unknown }>;
let inFlight = 0;
let release: () => void = () => {};
/** The browser's cookies. */
let jar: Map<string, string>;

function browserOf(cookie: string) {
  jar = new Map(
    cookie
      .split("; ")
      .filter(Boolean)
      .map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]),
  );
}
const cookieHeader = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
const browserHeaders = () => new Headers({ cookie: cookieHeader(), origin: WEB });

async function wire(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input), "http://localhost");
  const path = url.pathname;
  requests.push(path);
  const fate = fates[path] ?? "passes";
  inFlight++;
  try {
    if (fate === "held") await new Promise<void>((resolve) => (release = resolve));
    if (fate === "never arrives") throw new TypeError("Failed to fetch");
    if (fate === "thrown") throw new DOMException("The operation was aborted.", "AbortError");
    if (fate === "answered 500 in its place") {
      return Response.json(
        { message: "Internal server error" },
        { status: 500, statusText: "Internal Server Error" },
      );
    }
    const headers = new Headers(init.headers);
    headers.set("cookie", cookieHeader());
    headers.set("origin", WEB);
    const res = await h.auth.handler(
      new Request(`${WEB}${path}${url.search}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body as string | undefined,
        redirect: "manual",
      }),
    );
    for (const line of res.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const [name, value] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
      if (value === "" || /max-age=0/i.test(line)) jar.delete(name);
      else jar.set(name, value);
    }
    if (res.headers.get("content-type")?.includes("application/json")) {
      answers.push({ path, body: await res.clone().json() });
    }
    if (fate === "carried out, answer lost") throw new TypeError("Failed to fetch");
    if (fate === "carried out, answered 502") return new Response("Bad Gateway", { status: 502 });
    return res;
  } finally {
    inFlight--;
  }
}

/** The two ways a request fails without the server having done anything. */
const NOT_DONE: Fate[] = ["never arrives", "answered 500 in its place"];
/** The two ways the server does it and the page does not learn. */
const DONE_UNHEARD: Fate[] = ["carried out, answer lost", "carried out, answered 502"];
const unreachable = (fate: Fate) => fate === "never arrives" || fate === "carried out, answer lost";

// --- The page ---------------------------------------------------------------------------

let root: Root;
let host: HTMLElement;
let unhandled: unknown[];
const onUnhandled = (reason: unknown) => unhandled.push(reason);

/** Until the page and the server have nothing more to say to each other. */
async function quiet() {
  let calm = 0;
  for (let i = 0; i < 400 && calm < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    calm = inFlight === 0 ? calm + 1 : 0;
  }
}
async function show(element: ReactElement) {
  await act(async () => root.render(element));
}
const buttonNamed = (name: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
async function press(name: string) {
  await act(async () => {
    buttonNamed(name).click();
    await quiet();
  });
}
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((a) => a.textContent ?? "");
/** The one message on the page, without the "Error." label of a notice. */
const said = () => {
  expect(alerts()).toHaveLength(1);
  return alerts()[0]!.replace(/^Error[.:] /, "");
};
/** Where the page sent the browser, in order (issue #494): see `page-navigation.ts`. */
let navigation: Navigations;
const wentTo = () => navigation.targets;
const went = () => [...router.push.mock.calls, ...router.replace.mock.calls].map((c) => c[0]);

async function sessionNow() {
  return h.auth.api.getSession({ headers: browserHeaders(), query: { disableCookieCache: true } });
}

beforeAll(async () => {
  h = await setupDashboardTest();
});

beforeEach(() => {
  fates = {};
  requests = [];
  answers = [];
  unhandled = [];
  release = () => {};
  router.refresh.mockReset();
  router.push.mockClear();
  router.replace.mockClear();
  vi.stubGlobal("fetch", wire);
  process.on("unhandledRejection", onUnhandled);
  navigation = recordNavigations();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  await quiet();
  process.off("unhandledRejection", onUnhandled);
  navigation.stop();
  vi.unstubAllGlobals();
  expect(unhandled).toEqual([]);
});

const SIGN_OUT = "/api/auth/sign-out";
const SESSION = "/api/auth/get-session";
const DECLINE = "/api/auth/organization/reject-invitation";
const ACCEPT = "/api/auth/organization/accept-invitation";
const SET_ACTIVE = "/api/auth/organization/set-active";
const CONSENT = "/api/auth/oauth2/consent";
const SIGN_IN = "/api/auth/sign-in/email";

describe("Sign out", () => {
  let person: Person;
  beforeAll(async () => {
    person = await h.signUp("Leaver");
  });
  beforeEach(async () => {
    // A session of its own for each test.
    browserOf(await h.signIn(person.email));
    expect(await sessionNow()).not.toBeNull();
  });

  it("goes to the sign-in page once the server ended the session", async () => {
    await show(createElement(SignOutButton));
    await press("Sign out");
    expect(requests).toEqual([SIGN_OUT]);
    expect(router.replace).toHaveBeenCalledWith("/sign-in");
    expect(alerts()).toEqual([]);
    expect(await sessionNow()).toBeNull();
  });

  it.each(NOT_DONE)(
    "the request %s: the server still has the session, the page says so and stays",
    async (fate) => {
      fates[SIGN_OUT] = fate;
      await show(createElement(SignOutButton));
      await press("Sign out");
      expect(requests).toEqual([SIGN_OUT, SESSION]);
      expect(await sessionNow()).not.toBeNull();
      expect(went()).toEqual([]);
      expect(said()).toBe(
        unreachable(fate)
          ? "Could not sign out. The server could not be reached. You are still signed in. Try again."
          : "Could not sign out. You are still signed in. Try again.",
      );
      expect(buttonNamed("Sign out").disabled).toBe(false);
      // Trying again with the wire mended signs out.
      fates = {};
      await press("Sign out");
      expect(router.replace).toHaveBeenCalledWith("/sign-in");
      expect(await sessionNow()).toBeNull();
    },
  );

  it.each(DONE_UNHEARD)(
    "the request is %s: the session is gone, so the page goes to the sign-in page",
    async (fate) => {
      fates[SIGN_OUT] = fate;
      await show(createElement(SignOutButton));
      await press("Sign out");
      // The real answer of get-session without a session is what the page acts on.
      expect(requests).toEqual([SIGN_OUT, SESSION]);
      expect(await sessionNow()).toBeNull();
      expect(router.replace).toHaveBeenCalledWith("/sign-in");
      expect(alerts()).toEqual([]);
    },
  );

  it.each(NOT_DONE)(
    "neither request gets through (%s): says it could not be confirmed, claims neither state",
    async (fate) => {
      fates[SIGN_OUT] = fate;
      fates[SESSION] = fate;
      await show(createElement(SignOutButton));
      await press("Sign out");
      expect(went()).toEqual([]);
      expect(said()).toBe(
        unreachable(fate)
          ? "Could not confirm that you are signed out. The server could not be reached. Try again."
          : "Could not confirm that you are signed out. Try again.",
      );
      expect(said()).not.toMatch(/still signed in|Internal/);
      expect(buttonNamed("Sign out").disabled).toBe(false);
    },
  );

  it("pressing again after a sign-out that was carried out and not heard of is safe", async () => {
    fates[SIGN_OUT] = "carried out, answer lost";
    fates[SESSION] = "never arrives";
    await show(createElement(SignOutButton));
    await press("Sign out");
    expect(await sessionNow()).toBeNull();
    expect(said()).toMatch(/^Could not confirm that you are signed out\./);
    fates = {};
    await press("Sign out");
    expect(router.replace).toHaveBeenCalledWith("/sign-in");
    expect(alerts()).toEqual([]);
  });
});

describe("An invitation", () => {
  let invitee: Person;
  let owner: Person;
  let invitationId: string;
  /** Whether the page's question about the invitation gets through. */
  let stateReadable: boolean;
  const readState = async (id: string): Promise<InvitationState> => {
    if (!stateReadable) throw new TypeError("Failed to fetch");
    return invitationState(h.db, asPerson(invitee), id);
  };
  const asPerson = (person: Person, emailVerified = true) => ({
    id: person.userId,
    email: person.email,
    emailVerified,
  });
  const actions = () =>
    createElement(InvitationActions, {
      invitationId,
      organizationId: owner.organizationId,
      inviter: owner.email,
      readState,
    });
  /**
   * What Better Auth leaves when adding the member fails after it marked the invitation
   * accepted (it does the first before, and outside, the transaction of the second).
   */
  async function acceptedWithoutJoining() {
    await h.db
      .update(schema.invitations)
      .set({ status: "accepted" })
      .where(eq(schema.invitations.id, invitationId));
  }
  async function statusInDatabase() {
    const [row] = await h.db
      .select({ status: schema.invitations.status })
      .from(schema.invitations)
      .where(eq(schema.invitations.id, invitationId));
    return row?.status;
  }
  async function isMember() {
    const rows = await h.db
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(
        and(
          eq(schema.members.userId, invitee.userId),
          eq(schema.members.organizationId, owner.organizationId),
        ),
      );
    return rows.length === 1;
  }

  beforeAll(async () => {
    invitee = await h.signUp("Invitee");
  });
  beforeEach(async () => {
    // A new organization invites the same person each time.
    owner = await h.signUp("Inviter");
    const invitation = await h.auth.api.createInvitation({
      headers: owner.headers,
      body: { email: invitee.email, role: "member", organizationId: owner.organizationId },
    });
    invitationId = invitation.id;
    stateReadable = true;
    browserOf(invitee.headers.get("cookie")!);
    await show(actions());
  });

  describe("Accept", () => {
    it("joins, opens the organization, goes to the dashboard", async () => {
      await press("Accept");
      expect(requests).toEqual([ACCEPT, SET_ACTIVE]);
      expect(await statusInDatabase()).toBe("accepted");
      expect(await isMember()).toBe(true);
      expect((await sessionNow())?.session.activeOrganizationId).toBe(owner.organizationId);
      expect(router.push).toHaveBeenCalledWith("/app");
      expect(alerts()).toEqual([]);
    });

    it.each(NOT_DONE)(
      "the request %s: nothing joined, the page says it is still open and why, and can be tried again",
      async (fate) => {
        fates[ACCEPT] = fate;
        await press("Accept");
        expect(await statusInDatabase()).toBe("pending");
        expect(await isMember()).toBe(false);
        expect(went()).toEqual([]);
        expect(said()).toBe(
          unreachable(fate)
            ? "Could not accept the invitation. The server could not be reached. It is still open. Try again."
            : "Could not accept the invitation. It is still open. Try again.",
        );
        expect(buttonNamed("Accept").disabled).toBe(false);
        expect(buttonNamed("Decline").disabled).toBe(false);
        fates = {};
        await press("Accept");
        expect(await isMember()).toBe(true);
        expect(router.push).toHaveBeenCalledWith("/app");
      },
    );

    it.each(DONE_UNHEARD)(
      "the request is %s: the person IS a member, and the page goes on to open the organization",
      async (fate) => {
        fates[ACCEPT] = fate;
        await press("Accept");
        expect(await statusInDatabase()).toBe("accepted");
        expect(await isMember()).toBe(true);
        expect(requests).toEqual([ACCEPT, SET_ACTIVE]);
        expect(router.push).toHaveBeenCalledWith("/app");
        expect(alerts()).toEqual([]);
        // Accept and Decline are not offered for an invitation that is used up.
        expect(buttonNamed("Accept")).toBeUndefined();
      },
    );

    it("withdrawn while the page was open: says it is no longer open, offers the dashboard", async () => {
      await h.auth.api.cancelInvitation({ headers: owner.headers, body: { invitationId } });
      await press("Accept");
      expect(said()).toBe(INVITATION_CLOSED);
      expect(INVITATION_CLOSED).toBe(
        "This invitation is no longer open. It may have expired, been used or been withdrawn.",
      );
      expect(buttonNamed("Accept")).toBeUndefined();
      expect(buttonNamed("Decline")).toBeUndefined();
      expect(await isMember()).toBe(false);
      await press("Go to the dashboard");
      expect(router.push).toHaveBeenCalledWith("/app");
    });

    it("declined in another tab meanwhile: says so, does not join", async () => {
      await h.auth.api.rejectInvitation({ headers: invitee.headers, body: { invitationId } });
      await press("Accept");
      expect(said()).toBe(ALREADY_DECLINED);
      expect(await isMember()).toBe(false);
      expect(buttonNamed("Accept")).toBeUndefined();
    });

    it("pressed by someone it was not sent to: the same answer as for one that does not exist", async () => {
      const stranger = await h.signUp("Stranger");
      browserOf(stranger.headers.get("cookie")!);
      const asStranger = createElement(InvitationActions, {
        invitationId,
        organizationId: owner.organizationId,
        inviter: owner.email,
        readState: (id: string) => invitationState(h.db, asPerson(stranger), id),
      });
      await show(asStranger);
      await press("Accept");
      expect(said()).toBe(INVITATION_CLOSED);
      expect(await statusInDatabase()).toBe("pending");
    });

    it("marked accepted but never joined: says so and who can invite them again, and does not loop", async () => {
      await acceptedWithoutJoining();
      expect(await isMember()).toBe(false);
      await press("Accept");
      expect(said()).toBe(
        `This invitation was used, but you are not a member of the organization. Ask ${owner.email} to invite you again.`,
      );
      expect(said()).not.toMatch(/You joined/);
      // Nothing on this page can add them: no Accept, no "Open the organization".
      expect(buttonNamed("Accept")).toBeUndefined();
      expect(buttonNamed("Open the organization")).toBeUndefined();
      expect(requests.filter((p) => p === SET_ACTIVE)).toEqual([]);
      expect(went()).toEqual([]);
      await press("Go to the dashboard");
      expect(router.push).toHaveBeenCalledWith("/app");
    });

    it.each(NOT_DONE)(
      "nothing can be learned (%s, and the question about it fails): says only that",
      async (fate) => {
        fates[ACCEPT] = fate;
        stateReadable = false;
        await press("Accept");
        expect(said()).toBe(
          unreachable(fate)
            ? "Could not confirm what happened to the invitation. The server could not be reached. Try again."
            : "Could not confirm what happened to the invitation. Try again.",
        );
        expect(said()).not.toMatch(/still open|Internal/);
        expect(buttonNamed("Accept").disabled).toBe(false);
      },
    );

    it("the server's own answer is what is known when the question about it fails", async () => {
      await h.auth.api.cancelInvitation({ headers: owner.headers, body: { invitationId } });
      stateReadable = false;
      await press("Accept");
      // The server's answer, in Shoko's words, with nothing added that is not known.
      expect(said()).toBe("Could not accept the invitation. This invitation is no longer open.");
    });

    it.each(NOT_DONE)(
      "joined, but opening the organization %s: says they joined, retries only the opening",
      async (fate) => {
        fates[SET_ACTIVE] = fate;
        await press("Accept");
        expect(await isMember()).toBe(true);
        expect(went()).toEqual([]);
        expect(said()).toBe(JOINED_NOT_OPENED);
        expect(buttonNamed("Accept")).toBeUndefined();
        expect(buttonNamed("Decline")).toBeUndefined();
        fates = {};
        await press("Open the organization");
        expect(requests.filter((p) => p === ACCEPT)).toHaveLength(1);
        expect((await sessionNow())?.session.activeOrganizationId).toBe(owner.organizationId);
        expect(router.push).toHaveBeenCalledWith("/app");
      },
    );
  });

  describe("Decline", () => {
    it("declines, goes to the dashboard", async () => {
      await press("Decline");
      expect(requests).toEqual([DECLINE]);
      expect(await statusInDatabase()).toBe("rejected");
      expect(router.push).toHaveBeenCalledWith("/app");
    });

    it.each(NOT_DONE)(
      "the request %s: still open, the page says so and why, and can be tried again",
      async (fate) => {
        fates[DECLINE] = fate;
        await press("Decline");
        expect(await statusInDatabase()).toBe("pending");
        expect(went()).toEqual([]);
        expect(said()).toBe(
          unreachable(fate)
            ? "Could not decline the invitation. The server could not be reached. It is still open. Try again."
            : "Could not decline the invitation. It is still open. Try again.",
        );
        expect(said()).not.toMatch(/Internal/);
        fates = {};
        await press("Decline");
        expect(await statusInDatabase()).toBe("rejected");
        expect(router.push).toHaveBeenCalledWith("/app");
      },
    );

    it.each(DONE_UNHEARD)(
      "the request is %s: it IS declined, and the page goes to the dashboard",
      async (fate) => {
        fates[DECLINE] = fate;
        await press("Decline");
        expect(await statusInDatabase()).toBe("rejected");
        expect(router.push).toHaveBeenCalledWith("/app");
        expect(alerts()).toEqual([]);
      },
    );

    it("accepted in another tab meanwhile: says so, declines nothing", async () => {
      await h.acceptInvitation(invitee, invitationId);
      await press("Decline");
      expect(said()).toBe(ALREADY_ACCEPTED);
      expect(await isMember()).toBe(true);
      expect(buttonNamed("Decline")).toBeUndefined();
    });

    it("marked accepted but never joined: the same true sentence, not 'you already accepted'", async () => {
      await acceptedWithoutJoining();
      await press("Decline");
      expect(said()).toMatch(/^This invitation was used, but you are not a member/);
    });

    it("withdrawn while the page was open: says it is no longer open", async () => {
      await h.auth.api.cancelInvitation({ headers: owner.headers, body: { invitationId } });
      await press("Decline");
      expect(said()).toBe(INVITATION_CLOSED);
    });
  });

  describe("what the page may learn about an invitation (invitationState)", () => {
    const asInvitee = (id: string, now?: Date) => invitationState(h.db, asPerson(invitee), id, now);

    it("says accepted only when the person is a member; an accepted invitation without one is used", async () => {
      await acceptedWithoutJoining();
      expect(await asInvitee(invitationId)).toBe("used");
    });

    it("says used again once a member who accepted has been removed", async () => {
      await h.acceptInvitation(invitee, invitationId);
      expect(await asInvitee(invitationId)).toBe("accepted");
      await h.db
        .delete(schema.members)
        .where(
          and(
            eq(schema.members.userId, invitee.userId),
            eq(schema.members.organizationId, owner.organizationId),
          ),
        );
      expect(await asInvitee(invitationId)).toBe("used");
    });

    it("tells pending, accepted and declined apart for the person it was sent to", async () => {
      expect(await asInvitee(invitationId)).toBe("pending");
      await h.acceptInvitation(invitee, invitationId);
      expect(await asInvitee(invitationId)).toBe("accepted");
    });

    it("says declined once declined", async () => {
      await h.auth.api.rejectInvitation({ headers: invitee.headers, body: { invitationId } });
      expect(await asInvitee(invitationId)).toBe("rejected");
    });

    it("says gone for one that was withdrawn, has expired, or never existed", async () => {
      expect(await asInvitee(invitationId, new Date(Date.now() + 400 * 24 * 3600 * 1000))).toBe(
        "gone",
      );
      await h.auth.api.cancelInvitation({ headers: owner.headers, body: { invitationId } });
      expect(await asInvitee(invitationId)).toBe("gone");
      expect(await asInvitee("no-such-invitation")).toBe("gone");
      expect(await asInvitee("")).toBe("gone");
    });

    it("says gone to anyone else, whatever its state, and to an unverified address", async () => {
      const stranger = await h.signUp("Onlooker");
      const asStranger = () => invitationState(h.db, asPerson(stranger), invitationId);
      expect(await asStranger()).toBe("gone");
      await h.acceptInvitation(invitee, invitationId);
      expect(await asStranger()).toBe("gone");
      expect(await invitationState(h.db, asPerson(invitee, false), invitationId)).toBe("gone");
      // The address is compared as Better Auth compares it.
      expect(
        await invitationState(
          h.db,
          { ...asPerson(invitee), email: invitee.email.toUpperCase() },
          invitationId,
        ),
      ).toBe("accepted");
    });
  });
});

describe("The consent page: Allow grants the organization shown, or nothing", () => {
  let person: Person;
  let first: string;
  let second: string;
  let clientId: string;
  let organizations: Array<{ id: string; name: string }>;
  /** `router.refresh()`: the page again, from what the server holds now. */
  let refreshWorks: boolean;
  /** How long the picker waits for an answer to a switch. */
  let patienceMs: number;

  const activeNow = async () => (await sessionNow())!.session.activeOrganizationId as string;
  /** The page as the server renders it: picker and form both from the session it holds. */
  const page = async () => {
    const active = await activeNow();
    return createElement(
      "div",
      null,
      createElement(OrganizationPicker, { organizations, activeId: active, patienceMs }),
      createElement(ConsentForm, { organizationId: active }),
    );
  };
  const select = () => host.querySelector("select") as HTMLSelectElement;
  async function choose(id: string) {
    await act(async () => {
      // As a person does: the control changes, then the page hears about it.
      const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      setValue?.call(select(), id);
      select().dispatchEvent(new Event("change", { bubbles: true }));
      await quiet();
    });
  }
  async function granted() {
    const rows = await h.db
      .select({ referenceId: schema.oauthConsents.referenceId })
      .from(schema.oauthConsents)
      .where(eq(schema.oauthConsents.clientId, clientId));
    return rows.map((row) => row.referenceId);
  }
  const post = (path: string, body: unknown) =>
    h.auth.handler(
      new Request(`${WEB}/api/auth${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieHeader(), origin: WEB },
        body: JSON.stringify(body),
      }),
    );

  beforeAll(async () => {
    person = await h.signUp("Chooser");
    first = person.organizationId;
    browserOf(person.headers.get("cookie")!);
    const made = await post("/organization/create", { name: "Second Co", slug: "second-co-r51" });
    second = ((await made.json()) as { id: string }).id;
    organizations = [
      { id: first, name: "First Co" },
      { id: second, name: "Second Co" },
    ];
  });

  beforeEach(async () => {
    browserOf(await h.signIn(person.email));
    await post("/organization/set-active", { organizationId: first });
    expect(await activeNow()).toBe(first);
    // A new application asks to connect, and the browser lands on the consent page.
    const reg = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "An agent",
          redirect_uris: ["http://127.0.0.1:8765/callback"],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    clientId = ((await reg.json()) as { client_id: string }).client_id;
    const authorize = new URL(`${WEB}/api/auth/oauth2/authorize`);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: "http://127.0.0.1:8765/callback",
      scope: "openid libraries:read",
      state: "s",
      code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
      code_challenge_method: "S256",
      resource: `${h.config.mcp.resource}`,
    }).toString();
    const res = await h.auth.handler(
      new Request(authorize, {
        headers: {
          cookie: cookieHeader(),
          Accept: "text/html",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document",
        },
        redirect: "manual",
      }),
    );
    const location = res.headers.get("location") ?? ((await res.json()) as { url: string }).url;
    const consent = new URL(location, WEB);
    expect(consent.pathname).toBe("/consent");
    window.history.replaceState(null, "", `/consent${consent.search}`);
    refreshWorks = true;
    patienceMs = 20_000;
    router.refresh.mockImplementation(() => {
      if (refreshWorks) void page().then(show);
    });
    // Allow sends the browser to the application's address; this DOM cannot go there.
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      if (!String(args[0]).includes("Not implemented: navigation"))
        throw new Error(String(args[0]));
    });
    await show(await page());
    requests = [];
    answers = [];
    wentTo().length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("allows the organization shown", async () => {
    expect(select().value).toBe(first);
    await press("Allow");
    expect(requests).toEqual([CONSENT]);
    expect(await granted()).toEqual([first]);
  });

  /** The address the one consent answer sends the browser to. */
  function consentAnswer() {
    const sent = answers.filter((answer) => answer.path === CONSENT);
    expect(sent).toHaveLength(1);
    const body = sent[0]!.body as { redirect?: unknown; url?: unknown };
    expect(body.redirect).toBe(true);
    return new URL(String(body.url));
  }

  // Issue #494: Better Auth's client already follows `{ redirect: true, url }`; a second
  // navigation of the page's own sent the browser to the application's address twice, and a
  // local client that stops listening after the first showed "This site can't be reached".
  it("Allow sends the browser to the application's address once, with the code", async () => {
    await press("Allow");
    const to = consentAnswer();
    expect(`${to.origin}${to.pathname}`).toBe("http://127.0.0.1:8765/callback");
    expect(to.searchParams.get("code")).toBeTruthy();
    expect(to.searchParams.get("state")).toBe("s");
    expect(wentTo()).toEqual([to.href]);
  });

  it("Deny sends the browser to the application's error address once", async () => {
    await press("Deny");
    const to = consentAnswer();
    expect(`${to.origin}${to.pathname}`).toBe("http://127.0.0.1:8765/callback");
    expect(Object.fromEntries(to.searchParams)).toEqual({
      error: "access_denied",
      error_description: "User denied access",
      state: "s",
      iss: expect.any(String),
    });
    expect(wentTo()).toEqual([to.href]);
    expect(await granted()).toEqual([]);
  });

  // The switch is answered with the consent page's address (a call from a page with a signed
  // authorization query that renews the session is answered with where the authorization
  // goes next); followed, it reloaded the page the picker shows again itself.
  it("an organization switch sends the browser nowhere", async () => {
    await choose(second);
    expect(answers).toEqual([
      { path: SET_ACTIVE, body: { redirect: true, url: expect.stringMatching(/^\/consent\?/) } },
    ]);
    expect(wentTo()).toEqual([]);
    expect(select().value).toBe(second);
  });

  // Review of PR #522: a switch to an organization the application was allowed in before is
  // answered with the application's address and a new code (the authorization goes on for
  // that organization). The page still sends the browser nowhere: a connection is made by
  // Allow on the page that shows the organization, never by choosing one.
  it("a switch to an organization the application was allowed in: still nowhere, Allow decides", async () => {
    await choose(second);
    await press("Allow");
    expect(await granted()).toEqual([second]);
    // Later, the application asks again, and the consent page shows the first organization.
    await show(createElement("div"));
    await post("/organization/set-active", { organizationId: first });
    await show(await page());
    expect(select().value).toBe(first);
    answers = [];
    wentTo().length = 0;
    await choose(second);
    const [switched] = answers;
    expect(switched?.path).toBe(SET_ACTIVE);
    const to = new URL(String((switched?.body as { url?: unknown }).url), WEB);
    expect(`${to.origin}${to.pathname}`).toBe("http://127.0.0.1:8765/callback");
    expect(to.searchParams.get("code")).toBeTruthy();
    expect(wentTo()).toEqual([]);
    expect(select().value).toBe(second);
    await press("Allow");
    const allowed = consentAnswer();
    expect(wentTo()).toEqual([allowed.href]);
    expect(await granted()).toEqual([second]);
  });

  it("a switch the server made and confirmed: the select follows, Allow grants it", async () => {
    await choose(second);
    expect(await activeNow()).toBe(second);
    expect(select().value).toBe(second);
    expect(alerts()).toEqual([]);
    await press("Allow");
    expect(await granted()).toEqual([second]);
  });

  it.each(DONE_UNHEARD)(
    "the switch is %s: the select shows the NEW organization, and Allow grants that one",
    async (fate) => {
      fates[SET_ACTIVE] = fate;
      await choose(second);
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(await activeNow()).toBe(second);
      expect(select().value).toBe(second);
      expect(select().disabled).toBe(false);
      // Says only what is true whichever way it went.
      expect(said()).toBe(SWITCH_UNCONFIRMED);
      expect(said()).not.toMatch(/First Co|Second Co|still/);
      await press("Allow");
      expect(await granted()).toEqual([second]);
    },
  );

  it.each(NOT_DONE)(
    "the switch %s: the select shows the OLD organization, and Allow grants that one",
    async (fate) => {
      fates[SET_ACTIVE] = fate;
      await choose(second);
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(await activeNow()).toBe(first);
      expect(select().value).toBe(first);
      expect(said()).toBe(SWITCH_UNCONFIRMED);
      await press("Allow");
      expect(await granted()).toEqual([first]);
    },
  );

  it("a page that could not be shown again: Allow names what it shows, the server refuses, nothing is granted", async () => {
    // The switch reached the server; its answer and the page's re-rendering were both lost.
    fates[SET_ACTIVE] = "carried out, answer lost";
    refreshWorks = false;
    await choose(second);
    expect(await activeNow()).toBe(second);
    expect(select().value).toBe(first);
    router.refresh.mockClear();
    await press("Allow");
    expect(await granted()).toEqual([]);
    // Still the page that was refused: that is an error, and says so.
    expect(alerts().some((text) => text.includes(ORGANIZATION_CHANGED))).toBe(true);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(buttonNamed("Allow").disabled).toBe(false);
    // Shown again, it names what the server holds: nothing is wrong any more, so the error
    // is gone and a plain note says why Allow is asked again.
    await show(await page());
    expect(select().value).toBe(second);
    // (The picker still says its switch was never confirmed, which stays true.)
    expect(alerts().some((text) => text.includes(ORGANIZATION_CHANGED))).toBe(false);
    expect(host.textContent).toContain(ORGANIZATION_NOW_SHOWN);
    await press("Allow");
    expect(await granted()).toEqual([second]);
  });

  it("a refused Allow shows the page again, and Allow waits for it", async () => {
    // The organization was switched elsewhere; this page still shows the first.
    await post("/organization/set-active", { organizationId: second });
    await press("Allow");
    expect(await granted()).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(select().value).toBe(second);
    expect(alerts()).toEqual([]);
    expect(host.textContent).toContain(ORGANIZATION_NOW_SHOWN);
    expect(buttonNamed("Allow").disabled).toBe(false);
  });

  describe("shown again from history", () => {
    const shownAgain = (persisted: boolean) =>
      act(async () => {
        window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
        await quiet();
      });

    it("tells the browser not to put a remembered choice back into the select", () => {
      expect(select().getAttribute("autocomplete")).toBe("off");
    });

    it("sets the select from the page again when the browser has put an old choice into it", async () => {
      // What form restoration does: the control's value changes with no event.
      select().value = second;
      expect(select().value).toBe(second);
      await shownAgain(false);
      expect(select().value).toBe(first);
      expect(router.refresh).not.toHaveBeenCalled();
    });

    it("asks the server for the page again when it comes out of the back-forward cache", async () => {
      // Switched in another tab while this page sat in history.
      await post("/organization/set-active", { organizationId: second });
      select().value = first;
      await shownAgain(true);
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(select().value).toBe(second);
      await press("Allow");
      expect(await granted()).toEqual([second]);
    });
  });

  it("Allow and Deny wait while a switch is under way", async () => {
    fates[SET_ACTIVE] = "held";
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      setValue?.call(select(), second);
      select().dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(select().disabled).toBe(true);
    expect(buttonNamed("Allow").disabled).toBe(true);
    expect(buttonNamed("Deny").disabled).toBe(true);
    // Pressing it now does nothing.
    buttonNamed("Allow").click();
    expect(requests.filter((p) => p === CONSENT)).toEqual([]);
    await act(async () => {
      release();
      await quiet();
    });
    expect(select().value).toBe(second);
    expect(buttonNamed("Allow").disabled).toBe(false);
    await press("Allow");
    expect(await granted()).toEqual([second]);
  });

  it("a switch that throws: the page stops waiting, says it is unconfirmed, and Allow works", async () => {
    fates[SET_ACTIVE] = "thrown";
    await choose(second);
    expect(select().disabled).toBe(false);
    expect(buttonNamed("Allow").disabled).toBe(false);
    expect(buttonNamed("Deny").disabled).toBe(false);
    expect(said()).toBe(SWITCH_UNCONFIRMED);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(select().value).toBe(first);
    await press("Allow");
    expect(await granted()).toEqual([first]);
  });

  it("a switch that is never answered: after its patience the page stops waiting", async () => {
    patienceMs = 150;
    await show(await page());
    fates[SET_ACTIVE] = "held";
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      setValue?.call(select(), second);
      select().dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(buttonNamed("Allow").disabled).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(select().disabled).toBe(false);
    expect(buttonNamed("Allow").disabled).toBe(false);
    expect(buttonNamed("Deny").disabled).toBe(false);
    expect(said()).toBe(SWITCH_UNCONFIRMED);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    // The answer that comes after the page gave up changes nothing on the page.
    await act(async () => {
      release();
      await quiet();
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    // The server did switch in the end; Allow names what the page shows, and is refused.
    expect(await activeNow()).toBe(second);
    await press("Allow");
    expect(await granted()).toEqual([]);
  });

  it("an Allow that throws: the buttons come back, with the form's own words", async () => {
    fates[CONSENT] = "thrown";
    await press("Allow");
    expect(buttonNamed("Allow").disabled).toBe(false);
    expect(buttonNamed("Deny").disabled).toBe(false);
    expect(said()).toBe("Could not complete the request. Try again.");
    fates = {};
    await press("Allow");
    expect(await granted()).toEqual([first]);
  });

  it.each(NOT_DONE)(
    "Allow itself %s: nothing granted, the page says so in its own words and can be tried again",
    async (fate) => {
      fates[CONSENT] = fate;
      await press("Allow");
      expect(await granted()).toEqual([]);
      expect(said()).toBe(
        unreachable(fate)
          ? "Could not reach the server. Try again."
          : "Could not complete the request. Try again.",
      );
      expect(said()).not.toMatch(/Internal/);
      fates = {};
      await press("Allow");
      expect(await granted()).toEqual([first]);
    },
  );
});

// Issue #494: the sign-in that continues an authorization is answered with where it goes
// next. Followed by Better Auth's client and again by the form, it asked twice; when the
// client was approved before, that next place is the application's address with a code.
describe("Sign in during an authorization: the browser goes on once", () => {
  const CALLBACK = "http://127.0.0.1:8766/callback";
  let person: Person;
  let clientId: string;

  /** The sign-in page as the authorization endpoint sends a signed-out browser to it. */
  async function signInPageOfAnAuthorization() {
    const authorize = new URL(`${WEB}/api/auth/oauth2/authorize`);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: "openid libraries:read",
      state: "t",
      code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
      code_challenge_method: "S256",
      resource: `${h.config.mcp.resource}`,
    }).toString();
    const res = await h.auth.handler(
      new Request(authorize, {
        headers: {
          Accept: "text/html",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document",
        },
        redirect: "manual",
      }),
    );
    const page = new URL(res.headers.get("location")!, WEB);
    expect(page.pathname).toBe("/sign-in");
    window.history.replaceState(null, "", `/sign-in${page.search}`);
  }

  async function signInWithPassword() {
    await show(createElement(SignInForm, { next: "/app" }));
    const field = (id: string) => host.querySelector(`#${id}`) as HTMLInputElement;
    field("email").value = person.email;
    field("password").value = "a-long-test-password";
    await press("Sign in");
    const sent = answers.filter((answer) => answer.path === SIGN_IN);
    expect(sent).toHaveLength(1);
    return sent[0]!.body as { redirect?: unknown; url?: unknown };
  }

  beforeAll(async () => {
    person = await h.signUp("Returner");
    const reg = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "A returning agent",
          redirect_uris: [CALLBACK],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    clientId = ((await reg.json()) as { client_id: string }).client_id;
  });

  beforeEach(() => {
    jar = new Map();
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("not yet approved: on to the consent page, once", async () => {
    await signInPageOfAnAuthorization();
    const answer = await signInWithPassword();
    expect(answer.redirect).toBe(true);
    expect(String(answer.url)).toMatch(/\/consent\?/);
    expect(wentTo()).toEqual([new URL(String(answer.url), window.location.href).href]);
  });

  it("approved before: on to the application's address with a code, once", async () => {
    // Allowed once, on the consent page the first sign-in led to.
    await signInPageOfAnAuthorization();
    const first = await signInWithPassword();
    window.history.replaceState(
      null,
      "",
      new URL(String(first.url), WEB).pathname + new URL(String(first.url), WEB).search,
    );
    await act(async () =>
      root.render(createElement(ConsentForm, { organizationId: person.organizationId })),
    );
    await press("Allow");
    // Signed out, and back through the same application's authorization.
    jar = new Map();
    answers = [];
    wentTo().length = 0;
    await act(async () => root.render(createElement("div")));
    await signInPageOfAnAuthorization();
    const answer = await signInWithPassword();
    expect(answer.redirect).toBe(true);
    const to = new URL(String(answer.url));
    expect(`${to.origin}${to.pathname}`).toBe(CALLBACK);
    expect(to.searchParams.get("code")).toBeTruthy();
    expect(wentTo()).toEqual([to.href]);
  });

  it("no authorization under way: to the page it was asked for, once", async () => {
    window.history.replaceState(null, "", "/sign-in?next=%2Fapp");
    const answer = await signInWithPassword();
    expect(answer.redirect).toBe(false);
    expect(wentTo()).toEqual([`${window.location.origin}/app`]);
  });
});
