/**
 * A minimal streaming tar reader (ustar + pax + GNU long names), enough for GitHub
 * tarballs. Entries are read one at a time from the stream; only files the caller wants
 * are buffered, everything else is skipped as it streams past. Nothing touches disk,
 * which matters on Cloud Run where the filesystem is memory.
 */
export interface TarEntry {
  path: string;
  size: number;
  type: "file" | "other";
  /** Present only when `want` returned true. */
  data?: Uint8Array;
}

export interface TarOptions {
  /** Decide from path and size whether to buffer this file's bytes. */
  want: (path: string, size: number) => boolean;
  /** Called with pax global headers (GitHub puts the commit sha in `comment`). */
  onGlobalHeader?: (headers: Record<string, string>) => void;
}

const BLOCK = 512;

class ByteReader {
  private chunks: Uint8Array[] = [];
  private size = 0;
  private done = false;

  constructor(private readonly source: AsyncIterator<Uint8Array>) {}

  private async fill(n: number) {
    while (this.size < n && !this.done) {
      const r = await this.source.next();
      if (r.done) this.done = true;
      else if (r.value.length) {
        this.chunks.push(r.value);
        this.size += r.value.length;
      }
    }
  }

  async read(n: number): Promise<Uint8Array | null> {
    await this.fill(n);
    if (this.size < n) return null;
    const out = new Uint8Array(n);
    let off = 0;
    while (off < n) {
      const c = this.chunks[0]!;
      const take = Math.min(c.length, n - off);
      out.set(c.subarray(0, take), off);
      off += take;
      if (take === c.length) this.chunks.shift();
      else this.chunks[0] = c.subarray(take);
    }
    this.size -= n;
    return out;
  }

  async skip(n: number): Promise<boolean> {
    let left = n;
    while (left > 0) {
      if (this.size === 0) {
        await this.fill(1);
        if (this.size === 0) return false;
      }
      const c = this.chunks[0]!;
      const take = Math.min(c.length, left);
      if (take === c.length) this.chunks.shift();
      else this.chunks[0] = c.subarray(take);
      this.size -= take;
      left -= take;
    }
    return true;
  }
}

const decoder = new TextDecoder();

function cstring(b: Uint8Array, start: number, len: number): string {
  const slice = b.subarray(start, start + len);
  const end = slice.indexOf(0);
  return decoder.decode(end === -1 ? slice : slice.subarray(0, end));
}

function octal(b: Uint8Array, start: number, len: number): number {
  // GNU base-256 encoding for large sizes: high bit of the first byte set.
  if (b[start]! & 0x80) {
    let v = 0;
    for (let i = start + 1; i < start + len; i++) v = v * 256 + b[i]!;
    return v;
  }
  const s = cstring(b, start, len).trim();
  return s ? parseInt(s, 8) : 0;
}

/** Pax records are `<length> <key>=<value>\n`, the length in bytes including itself. */
function parsePax(data: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < data.length) {
    const space = data.indexOf(0x20, i);
    if (space === -1) break;
    const len = parseInt(decoder.decode(data.subarray(i, space)), 10);
    if (!Number.isFinite(len) || len <= space - i) break;
    const record = decoder.decode(data.subarray(space + 1, i + len - 1)); // drop the newline
    const eq = record.indexOf("=");
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += len;
  }
  return out;
}

export async function* readTar(
  stream: AsyncIterable<Uint8Array>,
  options: TarOptions,
): AsyncGenerator<TarEntry> {
  const reader = new ByteReader(stream[Symbol.asyncIterator]());
  let pax: Record<string, string> = {};
  let longName: string | undefined;
  for (;;) {
    const header = await reader.read(BLOCK);
    if (!header) return;
    if (header.every((b) => b === 0)) return; // end-of-archive marker
    const typeflag = String.fromCharCode(header[156]!);
    let size = octal(header, 124, 12);
    const padded = Math.ceil(size / BLOCK) * BLOCK;

    if (typeflag === "x" || typeflag === "g" || typeflag === "L") {
      const data = await reader.read(padded);
      if (!data) return;
      const body = data.subarray(0, size);
      if (typeflag === "x") pax = parsePax(body);
      else if (typeflag === "g") options.onGlobalHeader?.(parsePax(body));
      else longName = cstring(body, 0, body.length);
      continue;
    }

    const prefix = cstring(header, 345, 155);
    const name = cstring(header, 0, 100);
    const path = pax.path ?? longName ?? (prefix ? `${prefix}/${name}` : name);
    if (pax.size) size = Number(pax.size);
    pax = {};
    longName = undefined;
    const dataLength = Math.ceil(size / BLOCK) * BLOCK;
    const isFile = typeflag === "0" || typeflag === "\0" || typeflag === "7";

    if (isFile && options.want(path, size)) {
      const data = await reader.read(dataLength);
      if (!data) return;
      yield { path, size, type: "file", data: data.subarray(0, size) };
    } else {
      if (!(await reader.skip(dataLength))) return;
      yield { path, size, type: isFile ? "file" : "other" };
    }
  }
}
