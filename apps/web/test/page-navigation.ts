/**
 * Where a page in the test DOM sends the browser (issue #494).
 *
 * jsdom does not load another document: `location.assign(url)` reports "Not implemented" and
 * the page stays. So the address itself is recorded here, as an absolute URL, each time
 * anything hands one to `location` (`assign`, `replace`, `href = …`), Better Auth's client
 * included, and then passed on to jsdom as before. A test can then say where the browser went
 * and how many times, not only how many. `location`'s own members cannot be replaced (they
 * are not configurable), so this wraps the implementation object behind them.
 */
export interface Navigations {
  /** Every address handed to `location`, in order, resolved against the page's address. */
  readonly targets: string[];
  /** Puts `location` back as it was. */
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

export function recordNavigations(): Navigations {
  const targets: string[] = [];
  const proto = Object.getPrototypeOf(implementationOf(window.location)) as LocationImpl;
  const { assign, replace } = proto;
  const href = Object.getOwnPropertyDescriptor(proto, "href")!;
  const record = (to: string) => {
    try {
      targets.push(new URL(to, window.location.href).href);
    } catch {
      targets.push(to);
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
    },
  };
}
