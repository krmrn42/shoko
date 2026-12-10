import type { Config } from "@shoko/config";
import { fakeProvider } from "./fake";
import { linearProvider } from "./linear";
import type { ConnectionProvider } from "./provider";

/**
 * The connection providers this process is configured for, by id (D25, issue #30). A
 * provider without its client id and secret is absent: it is not offered in the gallery,
 * its routes answer "not set up", and the worker fails its libraries' syncs with a message
 * instead of guessing. Each connector issue adds its descriptor here.
 */
export function connectionProviders(
  config: Pick<Config, "connections">,
): ReadonlyMap<string, ConnectionProvider> {
  const providers = new Map<string, ConnectionProvider>();
  if (config.connections.fake) {
    const fake = fakeProvider(config.connections.fake);
    providers.set(fake.id, fake);
  }
  if (config.connections.linear) {
    const linear = linearProvider(config.connections.linear);
    providers.set(linear.id, linear);
  }
  return providers;
}
