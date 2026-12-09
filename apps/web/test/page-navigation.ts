/**
 * Where a page in the test DOM sends the browser (issue #494).
 *
 * jsdom does not load another document: `location.assign(url)` reports "Not implemented" and
 * the page stays. So the address itself is recorded here, as an absolute URL, each time
 * anything hands one to `location` (`assign`, `replace`, `href = …`), Better Auth's client
 * included, and then passed on to jsdom as before. A test can then say where the browser went
 * and how many times, not only how many. `location`'s own members cannot be replaced (they
 * are not configurable), so this wraps the implementation object behind them.
 *
 * Every other way of leaving the page (a link clicked, `location.reload()`, a `pathname`
 * set, a form sent) is caught too, though not where it went: jsdom reports each navigation to
 * another document on its own console, and `stop()` throws when those reports outnumber the
 * recorded addresses that lead to another document (review of PR #522, Low 2). So a test that
 * records fails on any navigation it did not expect, whatever started it. A move to another
 * fragment of the same page is recorded when it goes through `location`, and not counted
 * otherwise.
 */
export interface Navigations {
  /** Every address handed to `location`, in order, resolved against the page's address. */
  readonly targets: string[];
  /**
   * Puts `location` back as it was, and throws if the page went to another document by a
   * route that was not recorded.
   */
  stop(): void;
}

type LocationImpl = {
  assign(url: string): void;
  replace(url: string): void;
  href: string;
};

function implementationOf(location: Location): LocationImpl {
  const key = Object.getOwnPropertySymbols(location).find((s) => s.description === "impl");
  if (!key) throw new Error("not jsdom's location: no implementation object to record from");
  return (location as unknown as Record<symbol, LocationImpl>)[key]!;
}

/** The test DOM's console, as vitest's jsdom environment exposes it (jsdom ships no types). */
interface PageConsole {
  on(event: "jsdomError", listener: (error: Error) => void): void;
  off(event: "jsdomError", listener: (error: Error) => void): void;
}
const pageConsole = () =>
  (globalThis as unknown as { jsdom: { virtualConsole: PageConsole } }).jsdom.virtualConsole;

/** The address without its fragment: what tells one document from another. */
const documentOf = (url: string) => url.replace(/#.*$/, "");

export function recordNavigations(): Navigations {
  const targets: string[] = [];
  /** Recorded addresses that lead to another document. */
  let recordedDocuments = 0;
  /** Navigations to another document that jsdom reported, whatever started them. */
  let reportedDocuments = 0;
  const onPageError = (error: Error) => {
    if (error.message.startsWith("Not implemented: navigation")) reportedDocuments++;
  };
  pageConsole().on("jsdomError", onPageError);
  const proto = Object.getPrototypeOf(implementationOf(window.location)) as LocationImpl;
  const { assign, replace } = proto;
  const href = Object.getOwnPropertyDescriptor(proto, "href")!;
  const record = (to: string) => {
    let target = to;
    try {
      target = new URL(to, window.location.href).href;
    } catch {
      // Not an address: jsdom refuses it as it would without this.
    }
    targets.push(target);
    if (
      !target.startsWith("javascript:") &&
      documentOf(target) !== documentOf(window.location.href)
    ) {
      recordedDocuments++;
    }
  };
  proto.assign = function (this: LocationImpl, url: string) {
    record(url);
    return assign.call(this, url);
  };
  proto.replace = function (this: LocationImpl, url: string) {
    record(url);
    return replace.call(this, url);
  };
  Object.defineProperty(proto, "href", {
    ...href,
    set(this: LocationImpl, url: string) {
      record(url);
      href.set!.call(this, url);
    },
  });
  return {
    targets,
    stop() {
      proto.assign = assign;
      proto.replace = replace;
      Object.defineProperty(proto, "href", href);
      pageConsole().off("jsdomError", onPageError);
      if (reportedDocuments !== recordedDocuments) {
        throw new Error(
          `The page went to another document ${reportedDocuments} times, ${recordedDocuments} of them through location (${targets.join(", ") || "none"}): a navigation by another route (a link, reload, a URL part set) is not expected.`,
        );
      }
    },
  };
}
