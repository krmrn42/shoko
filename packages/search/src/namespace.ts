/** Production's namespace prefix (D12). Other environments use their own (config, I5). */
export const PRODUCTION_NAMESPACE_PREFIX = "lib_";

/**
 * D12/D16: the turbopuffer namespace for a library. Only call this with a library id that
 * came back from @shoko/access (readableLibraryIds / assertCanRead), never with input
 * from a tool call. `prefix` is the environment's (`config.turbopuffer.namespacePrefix`);
 * production's is `lib_`.
 */
export function namespaceForLibrary(
  libraryId: string,
  prefix: string = PRODUCTION_NAMESPACE_PREFIX,
): string {
  if (!/^[A-Za-z0-9-]{1,100}$/.test(libraryId)) throw new Error("invalid library id");
  if (!/^[a-z][a-z0-9_-]{0,30}$/.test(prefix)) throw new Error("invalid namespace prefix");
  return `${prefix}${libraryId}`;
}
