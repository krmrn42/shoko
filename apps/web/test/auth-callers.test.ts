// @vitest-environment jsdom
/**
 * The callers of the auth client that used to carry on without reading the answer (third
 * review of PR #94, R3-1; issue #98): sign out, decline an invitation, open the organization
 * after accepting one, switch the organization on the consent page. For each: with the
 * server unreachable and with an HTTP 500 it does not go on as if it had succeeded, says so,
 * and can be tried again. Driven in a DOM with the real client over a `fetch` we control.
 */
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const { SIGN_OUT_FAILED, SIGN_OUT_UNCONFIRMED, SignOutButton } =
  await import("../app/(auth)/sign-out/sign-out-button");
const { ANSWER_UNCONFIRMED, DECLINE_FAILED, InvitationActions, JOINED_NOT_OPENED } =
  await import("../app/(auth)/accept-invitation/[id]/invitation-actions");
const { OrganizationPicker, SWITCH_UNCONFIRMED } =
  await import("../app/(auth)/consent/organization-picker");
const { ConsentForm, ORGANIZATION_CHANGED } = await import("../app/(auth)/consent/consent-form");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let requests: string[];
/** The headers of each request, in step with `requests`. */
let sent: Headers[];
let unhandled: unknown[];
const onUnhandled = (reason: unknown) => unhandled.push(reason);

type Answer = () => Promise<Response> | Response;
const unreachable: Answer = () => Promise.reject(new TypeError("Failed to fetch"));
const serverError: Answer = () => new Response(null, { status: 500 });
const ok: Answer = () => Response.json({ success: true });
const FAILURES: Array<[string, Answer]> = [
  ["the server cannot be reached", unreachable],
  ["the server answers 500", serverError],
];

/** What the server does with each auth path; anything not named succeeds. */
function network(byPath: Record<string, Answer>) {
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input instanceof Request ? input.url : input), "http://localhost")
      .pathname;
    requests.push(path);
    sent.push(new Headers(input instanceof Request ? input.headers : init?.headers));
    return (byPath[path] ?? ok)();
  });
}

async function show(element: ReactElement) {
  await act(async () => root.render(element));
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const buttonNamed = (name: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
async function press(name: string) {
  await act(async () => {
    buttonNamed(name).click();
    await settle();
  });
}
const alertText = () => host.querySelector('[role="alert"]')?.textContent ?? null;
const went = () => [...router.push.mock.calls, ...router.replace.mock.calls].map((c) => c[0]);

beforeEach(() => {
  requests = [];
  sent = [];
  unhandled = [];
  router.refresh.mockReset();
  router.push.mockClear();
  router.replace.mockClear();
  router.refresh.mockClear();
  process.on("unhandledRejection", onUnhandled);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  await settle();
  process.off("unhandledRejection", onUnhandled);
  vi.unstubAllGlobals();
  expect(unhandled).toEqual([]);
});

const SIGN_OUT = "/api/auth/sign-out";
const SESSION = "/api/auth/get-session";
const DECLINE = "/api/auth/organization/reject-invitation";
const ACCEPT = "/api/auth/organization/accept-invitation";
const INVITATION = "/api/auth/organization/get-invitation";
const SET_ACTIVE = "/api/auth/organization/set-active";
const CONSENT = "/api/auth/oauth2/consent";

const sessionThere: Answer = () => Response.json({ session: { id: "s" }, user: { id: "u" } });
const sessionGone: Answer = () => Response.json(null);
const invitationIs =
  (status: string): Answer =>
  () =>
    Response.json({ id: "inv_1", status });

describe("Sign out", () => {
  it("goes to the sign-in page once the server ended the session", async () => {
    network({});
    await show(createElement(SignOutButton));
    await press("Sign out");
    expect(requests).toEqual([SIGN_OUT]);
    expect(router.replace).toHaveBeenCalledWith("/sign-in");
    expect(alertText()).toBeNull();
  });

  it.each(FAILURES)(
    "when %s and the session is still there: stays, says still signed in, can be pressed again",
    async (_, failure) => {
      network({ [SIGN_OUT]: failure, [SESSION]: sessionThere });
      await show(createElement(SignOutButton));
      await press("Sign out");
      expect(went()).toEqual([]);
      expect(router.refresh).not.toHaveBeenCalled();
      expect(alertText()).toBe(SIGN_OUT_FAILED);
      expect(SIGN_OUT_FAILED).toBe("Could not sign out. You are still signed in. Try again.");
      expect(buttonNamed("Sign out").disabled).toBe(false);
      // Trying again with the server back signs out, and the message goes.
      network({});
      await press("Sign out");
      expect(router.replace).toHaveBeenCalledWith("/sign-in");
      expect(requests.filter((p) => p === SIGN_OUT)).toHaveLength(2);
    },
  );

  it.each(FAILURES)(
    "when %s but the server did end the session (the answer was lost): goes to the sign-in page",
    async (_, failure) => {
      network({ [SIGN_OUT]: failure, [SESSION]: sessionGone });
      await show(createElement(SignOutButton));
      await press("Sign out");
      expect(requests).toEqual([SIGN_OUT, SESSION]);
      expect(router.replace).toHaveBeenCalledWith("/sign-in");
      expect(alertText()).toBeNull();
    },
  );

  it.each(FAILURES)(
    "when %s for the look at the session too: says it could not be confirmed, claims neither",
    async (_, failure) => {
      network({ [SIGN_OUT]: failure, [SESSION]: failure });
      await show(createElement(SignOutButton));
      await press("Sign out");
      expect(went()).toEqual([]);
      expect(alertText()).toBe(SIGN_OUT_UNCONFIRMED);
      expect(SIGN_OUT_UNCONFIRMED).toBe("Could not confirm that you are signed out. Try again.");
      expect(alertText()).not.toContain("still signed in");
      expect(buttonNamed("Sign out").disabled).toBe(false);
      // Pressing again copes with "already done": signing out without a session succeeds.
      network({});
      await press("Sign out");
      expect(router.replace).toHaveBeenCalledWith("/sign-in");
    },
  );
});

describe("Decline an invitation", () => {
  const actions = () =>
    createElement(InvitationActions, { invitationId: "inv_1", organizationId: "org_1" });

  it("goes to the dashboard once the server recorded it", async () => {
    network({});
    await show(actions());
    await press("Decline");
    expect(requests).toEqual([DECLINE]);
    expect(router.push).toHaveBeenCalledWith("/app");
  });

  it.each(FAILURES)(
    "when %s and the invitation is still open: stays, says so, both buttons usable",
    async (_, failure) => {
      network({ [DECLINE]: failure, [INVITATION]: invitationIs("pending") });
      await show(actions());
      await press("Decline");
      expect(went()).toEqual([]);
      expect(alertText()).toContain(DECLINE_FAILED);
      expect(DECLINE_FAILED).toContain("It is still open.");
      expect(buttonNamed("Decline").disabled).toBe(false);
      expect(buttonNamed("Accept").disabled).toBe(false);
      network({});
      await press("Decline");
      expect(router.push).toHaveBeenCalledWith("/app");
    },
  );

  it.each(FAILURES)(
    "when %s but the server did decline it (the answer was lost): goes to the dashboard",
    async (_, failure) => {
      network({ [DECLINE]: failure, [INVITATION]: invitationIs("rejected") });
      await show(actions());
      await press("Decline");
      expect(requests).toEqual([DECLINE, INVITATION]);
      expect(router.push).toHaveBeenCalledWith("/app");
      expect(alertText()).toBeNull();
    },
  );

  it.each(FAILURES)(
    "when %s for the look at the invitation too: says it is not known, not that it is open",
    async (_, failure) => {
      network({ [DECLINE]: failure, [INVITATION]: failure });
      await show(actions());
      await press("Decline");
      expect(went()).toEqual([]);
      expect(alertText()).toContain(ANSWER_UNCONFIRMED);
      expect(alertText()).not.toContain("still open");
      expect(buttonNamed("Decline").disabled).toBe(false);
    },
  );
});

describe("Accept an invitation, then open the organization", () => {
  const actions = () =>
    createElement(InvitationActions, { invitationId: "inv_1", organizationId: "org_1" });

  it("joins, makes the organization active, then goes to the dashboard", async () => {
    network({});
    await show(actions());
    await press("Accept");
    expect(requests.slice(0, 2)).toEqual([ACCEPT, SET_ACTIVE]);
    expect(router.push).toHaveBeenCalledWith("/app");
  });

  it.each(FAILURES)(
    "when %s on accepting and the invitation is still open: stays, nothing joined, can be tried again",
    async (_, failure) => {
      network({ [ACCEPT]: failure, [INVITATION]: invitationIs("pending") });
      await show(actions());
      await press("Accept");
      expect(requests).toEqual([ACCEPT, INVITATION]);
      expect(went()).toEqual([]);
      expect(alertText()).not.toBeNull();
      expect(buttonNamed("Accept").disabled).toBe(false);
      expect(buttonNamed("Decline").disabled).toBe(false);
    },
  );

  it.each(FAILURES)(
    "when %s on accepting but the server did accept (the answer was lost): opens the organization",
    async (_, failure) => {
      network({ [ACCEPT]: failure, [INVITATION]: invitationIs("accepted") });
      await show(actions());
      await press("Accept");
      expect(requests.slice(0, 3)).toEqual([ACCEPT, INVITATION, SET_ACTIVE]);
      expect(router.push).toHaveBeenCalledWith("/app");
      expect(alertText()).toBeNull();
    },
  );

  it.each(FAILURES)(
    "when %s on opening it: says they joined, and retries only the opening",
    async (_, failure) => {
      network({ [SET_ACTIVE]: failure });
      await show(actions());
      await press("Accept");
      expect(went()).toEqual([]);
      expect(alertText()).toContain(JOINED_NOT_OPENED);
      expect(JOINED_NOT_OPENED).toBe("You joined, but we could not open the organization.");
      // The invitation is used up: accepting and declining are no longer offered.
      expect(buttonNamed("Accept")).toBeUndefined();
      expect(buttonNamed("Decline")).toBeUndefined();
      expect(buttonNamed("Open the organization").disabled).toBe(false);
      network({});
      await press("Open the organization");
      expect(requests.filter((p) => p === ACCEPT)).toHaveLength(1);
      expect(requests.filter((p) => p === SET_ACTIVE)).toHaveLength(2);
      expect(router.push).toHaveBeenCalledWith("/app");
    },
  );
});

describe("The consent page: the organization shown is the one Allow names", () => {
  const organizations = [
    { id: "org_a", name: "Acme" },
    { id: "org_b", name: "Other Co" },
  ];
  /** What the server holds, and how it treats a switch. */
  let server: { active: string; onSwitch: "commit" | "commit, answer lost" | "never arrives" };
  let lost: Answer;
  /** The page as the server renders it now: picker and form both from the server's value. */
  const page = () =>
    createElement(
      "div",
      null,
      createElement(OrganizationPicker, { organizations, activeId: server.active }),
      createElement(ConsentForm, { organizationId: server.active }),
    );
  const select = () => host.querySelector("select") as HTMLSelectElement;
  async function choose(id: string) {
    await act(async () => {
      // As a person does: the control changes, then the page hears about it.
      const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      setValue?.call(select(), id);
      select().dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
    });
  }
  /** The fake server: a switch is asked for in the request the picker sends. */
  function consentServer(consent: Answer = () => Response.json({ url: `${location.href}#code` })) {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), "http://localhost").pathname;
      requests.push(path);
      sent.push(new Headers(init?.headers));
      if (path === SET_ACTIVE) {
        const asked = (JSON.parse(String(init?.body)) as { organizationId: string }).organizationId;
        if (server.onSwitch === "never arrives") return lost();
        server.active = asked;
        return server.onSwitch === "commit" ? Response.json({ id: asked }) : lost();
      }
      return path === CONSENT ? consent() : ok();
    });
  }
  const organizationAllowNamed = () =>
    sent[requests.lastIndexOf(CONSENT)]?.get("x-shoko-organization");
  /** `router.refresh()` as Next does it: the page again, from what the server holds. */
  const refreshRendersFromServer = () =>
    router.refresh.mockImplementation(() => {
      void show(page());
    });

  beforeEach(() => {
    server = { active: "org_a", onSwitch: "commit" };
    lost = unreachable;
  });

  it("a switch the server made and confirmed: the select follows, Allow names it", async () => {
    consentServer();
    refreshRendersFromServer();
    await show(page());
    expect(select().value).toBe("org_a");
    await choose("org_b");
    expect(select().value).toBe("org_b");
    expect(alertText()).toBeNull();
    await press("Allow");
    expect(organizationAllowNamed()).toBe("org_b");
  });

  const LOST: Array<[string, Answer]> = [
    ["the connection dropped", unreachable],
    ["the front end answered 502", () => new Response(null, { status: 502 })],
  ];

  it.each(LOST)(
    "the server switched and the answer was lost (%s): the select shows the NEW one, Allow names it",
    async (_, how) => {
      lost = how;
      server.onSwitch = "commit, answer lost";
      consentServer();
      refreshRendersFromServer();
      await show(page());
      await choose("org_b");
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(server.active).toBe("org_b");
      expect(select().value).toBe(server.active);
      expect(select().disabled).toBe(false);
      // Says only what is true in either case.
      expect(alertText()).toContain(SWITCH_UNCONFIRMED);
      expect(alertText()).not.toMatch(/Acme|Other Co|still/);
      await press("Allow");
      expect(organizationAllowNamed()).toBe(server.active);
    },
  );

  it.each(LOST)(
    "the server did not switch and the answer was lost (%s): the select shows the OLD one, Allow names it",
    async (_, how) => {
      lost = how;
      server.onSwitch = "never arrives";
      consentServer();
      refreshRendersFromServer();
      await show(page());
      await choose("org_b");
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(server.active).toBe("org_a");
      expect(select().value).toBe(server.active);
      expect(alertText()).toContain(SWITCH_UNCONFIRMED);
      await press("Allow");
      expect(organizationAllowNamed()).toBe(server.active);
      // Trying the switch again with the server back works, and the message goes.
      server.onSwitch = "commit";
      await choose("org_b");
      expect(select().value).toBe("org_b");
      expect(alertText()).toBeNull();
    },
  );

  it("a page that could not be shown again names what it shows, and the server's refusal is told", async () => {
    // The switch reached the server; the answer and the re-rendering were both lost.
    server.onSwitch = "commit, answer lost";
    consentServer(() =>
      Response.json({ code: "ORGANIZATION_CHANGED", message: "x" }, { status: 409 }),
    );
    await show(page());
    await choose("org_b");
    expect(server.active).toBe("org_b");
    expect(select().value).toBe("org_a");
    router.refresh.mockClear();
    await press("Allow");
    // Allow named the organization on the page, which the server (consent-organization
    // test) refuses; the page says so and asks the server for the page again.
    expect(organizationAllowNamed()).toBe("org_a");
    const alerts = [...host.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
    expect(alerts.some((text) => text?.includes(ORGANIZATION_CHANGED))).toBe(true);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(buttonNamed("Allow").disabled).toBe(false);
  });
});
