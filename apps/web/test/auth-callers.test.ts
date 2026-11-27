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

const { SIGN_OUT_FAILED, SignOutButton } = await import("../app/(auth)/sign-out/sign-out-button");
const { DECLINE_FAILED, InvitationActions, JOINED_NOT_OPENED } =
  await import("../app/(auth)/accept-invitation/[id]/invitation-actions");
const { OrganizationPicker } = await import("../app/(auth)/consent/organization-picker");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let requests: string[];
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
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const path = new URL(String(input instanceof Request ? input.url : input), "http://localhost")
      .pathname;
    requests.push(path);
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
  unhandled = [];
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
const DECLINE = "/api/auth/organization/reject-invitation";
const ACCEPT = "/api/auth/organization/accept-invitation";
const SET_ACTIVE = "/api/auth/organization/set-active";

describe("Sign out", () => {
  it("goes to the sign-in page once the server ended the session", async () => {
    network({});
    await show(createElement(SignOutButton));
    await press("Sign out");
    expect(requests).toContain(SIGN_OUT);
    expect(router.replace).toHaveBeenCalledWith("/sign-in");
    expect(alertText()).toBeNull();
  });

  it.each(FAILURES)(
    "when %s: stays, says the person is still signed in, can be pressed again",
    async (_, failure) => {
      network({ [SIGN_OUT]: failure });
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
    "when %s: stays, says the invitation is still open, both buttons usable",
    async (_, failure) => {
      network({ [DECLINE]: failure });
      await show(actions());
      await press("Decline");
      expect(went()).toEqual([]);
      expect(alertText()).toContain(
        failure === unreachable ? "Could not reach the server. Try again." : DECLINE_FAILED,
      );
      expect(buttonNamed("Decline").disabled).toBe(false);
      expect(buttonNamed("Accept").disabled).toBe(false);
      network({});
      await press("Decline");
      expect(router.push).toHaveBeenCalledWith("/app");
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
    "when %s on accepting: stays, nothing joined, can be tried again",
    async (_, failure) => {
      network({ [ACCEPT]: failure });
      await show(actions());
      await press("Accept");
      expect(requests).toEqual([ACCEPT]);
      expect(went()).toEqual([]);
      expect(alertText()).not.toBeNull();
      expect(buttonNamed("Accept").disabled).toBe(false);
      expect(buttonNamed("Decline").disabled).toBe(false);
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

describe("The organization picker on the consent page", () => {
  const organizations = [
    { id: "org_a", name: "Acme" },
    { id: "org_b", name: "Other Co" },
  ];
  const picker = () => createElement(OrganizationPicker, { organizations, activeId: "org_a" });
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

  it("moves to the chosen organization once the server switched", async () => {
    network({});
    await show(picker());
    expect(select().value).toBe("org_a");
    await choose("org_b");
    expect(requests[0]).toBe(SET_ACTIVE);
    expect(select().value).toBe("org_b");
    expect(router.refresh).toHaveBeenCalled();
    expect(alertText()).toBeNull();
  });

  it.each(FAILURES)(
    "when %s: the select shows the organization Allow will bind, and says so",
    async (_, failure) => {
      network({ [SET_ACTIVE]: failure });
      await show(picker());
      await choose("org_b");
      expect(select().value).toBe("org_a");
      expect(select().disabled).toBe(false);
      expect(alertText()).toContain(
        "Could not switch to Other Co. Allow would still connect Acme. Try again.",
      );
      expect(router.refresh).not.toHaveBeenCalled();
      network({});
      await choose("org_b");
      expect(select().value).toBe("org_b");
      expect(alertText()).toBeNull();
    },
  );
});
