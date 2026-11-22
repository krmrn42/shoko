/**
 * D12/D16: the turbopuffer namespace for a library. Only call this with a library id that
 * came back from @shoko/access (readableLibraryIds / assertCanRead), never with input
 * from a tool call.
 */
export function namespaceForLibrary(libraryId: string): string {
  if (!/^[A-Za-z0-9-]{1,100}$/.test(libraryId)) throw new Error("invalid library id");
  return `lib_${libraryId}`;
}
