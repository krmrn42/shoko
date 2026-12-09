// @vitest-environment jsdom
/**
 * "Continue with Google" (PR #94 review, L5): every way the trip can end without leaving the
 * page leaves the button usable again. Driven through `GoogleButton` itself in a DOM, with
 * the real auth client over a `fetch` we control; for the endings the real client can no
 * longer produce (it turns an unreachable server into an error answer), its `social` call
 * is replaced.
 */
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as AuthClient from "@shoko/auth/client";
import { recordNavigations, type Navigations } from "./page-navigation";

const client = vi.hoisted(() => ({ social: null as null | (() => unknown) }));
vi.mock("@shoko/auth/client", async (original) => {
  const real = await original<typeof AuthClient>();
  return {
    ...real,
    authClient: {
      signIn: {
        social: (...args: Parameters<typeof real.authClient.signIn.social>) =>
          client.social ? client.social() : real.authClient.signIn.social(...args),
      },
    },
  };
});

const { GOOGLE_TRIP_PATIENCE_MS, GOOGLE_UNREACHED, GoogleButton } =
  await import("../app/(auth)/google-button");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let requests: string[];
let unhandled: unknown[];
/** Where the page sent the browser (issue #494). */
let navigation: Navigations;
const onUnhandled = (reason: unknown) => unhandled.push(reason);

/** What the server (or the network) does with the next start requests. */
function network(answer: (url: string) => Promise<Response> | Response) {
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    requests.push(new URL(url, "http://localhost").pathname);
    return answer(url);
  });
}

const button = () => host.querySelector("button") as HTMLButtonElement;
const statusLine = () => host.querySelector('p[role="status"]')?.textContent;
const alertText = () => host.querySelector('[role="alert"]')?.textContent ?? null;
/** One activation, and everything it sets off, settled. */
async function press() {
  await act(async () => {
    button().click();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
async function pageShownAgain(persisted: boolean) {
  await act(async () => {
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
  });
}

function expectUsableAgain(message: string | null) {
  expect(button().disabled).toBe(false);
  expect(button().getAttribute("aria-busy")).toBe("false");
  expect(statusLine()).toBe("");
  if (message === null) expect(alertText()).toBeNull();
  else expect(alertText()).toContain(message);
  expect(button().textContent).toBe("Continue with Google");
}

function expectWaiting() {
  expect(button().disabled).toBe(true);
  expect(button().getAttribute("aria-busy")).toBe("true");
  expect(statusLine()).toBe("Going to Google");
  expect(alertText()).toBeNull();
}

beforeEach(async () => {
  requests = [];
  unhandled = [];
  client.social = null;
  navigation = recordNavigations();
  process.on("unhandledRejection", onUnhandled);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(GoogleButton, { next: "/app" })));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  // A rejection nobody handled is reported a turn later.
  await new Promise((resolve) => setTimeout(resolve, 20));
  process.off("unhandledRejection", onUnhandled);
  navigation.stop();
  vi.unstubAllGlobals();
  expect(unhandled).toEqual([]);
});

// The server's answer that starts the trip: Google's address, to go to. This DOM does not
// load it; the page stays, and the address it was sent to is recorded.
const GOOGLE = "https://accounts.google.test/o/oauth2/v2/auth?client_id=c&state=s";
const started = () => Response.json({ url: GOOGLE, redirect: true });
const START = "/api/auth/sign-in/social";

describe("Continue with Google: the trip starts", () => {
  it("stays waiting, with one request, when the server answers with Google's address", async () => {
    network(started);
    expectUsableAgain(null);
    await press();
    expectWaiting();
    expect(requests).toEqual([START]);
    expect(navigation.targets).toEqual([GOOGLE]);
  });

  it("sends one request for two activations at once", async () => {
    network(started);
    await act(async () => {
      button().click();
      button().click();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expectWaiting();
    expect(requests).toEqual([START]);
    expect(navigation.targets).toEqual([GOOGLE]);
  });
});

describe("Continue with Google: every ending that stays on the page frees the button", () => {
  it("the request never arrives (fetch rejects)", async () => {
    network(() => Promise.reject(new TypeError("Failed to fetch")));
    await press();
    expectUsableAgain(GOOGLE_UNREACHED);
    expect(GOOGLE_UNREACHED).toBe("Could not reach Google. Try again.");
    // The browser's own words are not shown.
    expect(alertText()).not.toContain("Failed to fetch");
    network(started);
    await press();
    expectWaiting();
    expect(requests).toEqual([START, START]);
  });

  it("the server answers with an error and no words of its own", async () => {
    network(() => new Response(null, { status: 500 }));
    await press();
    expectUsableAgain(GOOGLE_UNREACHED);
    network(started);
    await press();
    expectWaiting();
    expect(requests).toEqual([START, START]);
  });

  it("the server refuses with words it wrote for the person: they are shown", async () => {
    const words = "Too many accounts were created from this network. Try again in an hour.";
    network(() => Response.json({ code: "TOO_MANY_SIGNUPS", message: words }, { status: 429 }));
    await press();
    expectUsableAgain(words);
    network(started);
    await press();
    expectWaiting();
    expect(requests).toEqual([START, START]);
  });

  it("Better Auth's own rate limit is said in Shoko's words", async () => {
    network(() =>
      Response.json({ message: "Too many requests. Please try again later." }, { status: 429 }),
    );
    await press();
    expectUsableAgain("Too many attempts. Wait a minute and try again.");
    expect(alertText()).not.toContain("Please try again later");
  });

  it("the server answers 200 with no address to go to", async () => {
    network(() => Response.json({ redirect: true }));
    await press();
    expectUsableAgain(GOOGLE_UNREACHED);
    network(started);
    await press();
    expectWaiting();
    expect(requests).toEqual([START, START]);
  });

  it("the server answers 200 with an address and says not to go there", async () => {
    network(() => Response.json({ url: "https://accounts.google.test/o", redirect: false }));
    await press();
    expectUsableAgain(GOOGLE_UNREACHED);
    expect(requests).toEqual([START]);
    expect(navigation.targets).toEqual([]);
  });

  it("the server answers 200 with an address the client will not go to (its scheme)", async () => {
    // The client's own rule for leaving: an address, told to go, and a safe scheme.
    network(() => Response.json({ url: "javascript:alert(1)", redirect: true }));
    await press();
    expectUsableAgain(GOOGLE_UNREACHED);
    expect(requests).toEqual([START]);
    expect(navigation.targets).toEqual([]);
  });

  it("the browser never leaves (navigation stopped): usable again after a while, nothing said", async () => {
    vi.useFakeTimers();
    try {
      network(started);
      await act(async () => {
        button().click();
        await vi.advanceTimersByTimeAsync(50);
      });
      expectWaiting();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(GOOGLE_TRIP_PATIENCE_MS - 100);
      });
      expectWaiting();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expectUsableAgain(null);
      await act(async () => {
        button().click();
        await vi.advanceTimersByTimeAsync(50);
      });
      expectWaiting();
      expect(requests).toEqual([START, START]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the client rejects", async () => {
    network(started);
    client.social = () => Promise.reject(new TypeError("Failed to fetch"));
    await press();
    expectUsableAgain(GOOGLE_UNREACHED);
    expect(requests).toEqual([]);
    client.social = null;
    await press();
    expectWaiting();
    expect(requests).toEqual([START]);
  });

  it("something in the handler throws at once", async () => {
    network(started);
    client.social = () => {
      throw new Error("not a function");
    };
    await press();
    expectUsableAgain(GOOGLE_UNREACHED);
    client.social = null;
    await press();
    expectWaiting();
    expect(requests).toEqual([START]);
  });

  it("the page is shown again from the browser's cache while it was waiting", async () => {
    // The first request is never answered: the person left for Google and came Back.
    network(() => new Promise<Response>(() => {}));
    await press();
    expectWaiting();
    await pageShownAgain(true);
    expectUsableAgain(null);
    network(started);
    await press();
    expectWaiting();
    expect(requests).toEqual([START, START]);
  });

  it("an answer to the press before the page was shown again changes nothing", async () => {
    let fail: (reason: unknown) => void = () => {};
    network(() => new Promise<Response>((_, reject) => (fail = reject)));
    await press();
    await pageShownAgain(true);
    network(started);
    await press();
    expectWaiting();
    // The abandoned request fails late: the second trip is still under way.
    await act(async () => {
      fail(new TypeError("Failed to fetch"));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expectWaiting();
  });

  it("an ordinary page show (not from the cache) does not interrupt a trip", async () => {
    network(started);
    await press();
    await pageShownAgain(false);
    expectWaiting();
  });
});
