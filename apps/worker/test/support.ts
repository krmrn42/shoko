import type {
  ChangesPage,
  Connector,
  ConnectorContext,
  DeltaSince,
  DeltaUnavailable,
  ListPage,
  SourceDocument,
  SourceDocumentRef,
} from "@shoko/connectors";
import { createLogger } from "@shoko/config/logger";
import type { Database } from "@shoko/db";
import { schema } from "@shoko/db";
import type { SyncJob } from "@shoko/jobs";
import { MemoryLibraryIndex } from "../src/memory-index";
import type { SyncDeps } from "../src/sync/engine";

type Snapshot = Map<string, { path: string; version: string; bytes: number }>;

/**
 * A source held in memory: what the fake connector lists and serves. Its delta works like
 * GitHub's: every listing (full or delta) snapshots the source and reports the snapshot as
 * `deltaCursor`; a delta diffs the snapshot it is given against a new one, so tests may
 * change `docs` directly. `reportsDeletes = false` makes it behave like a time-based
 * source whose change feed does not report removals.
 */
export class FakeSource {
  docs = new Map<string, { path: string; content: string; version: string }>();
  pageSize = 2;
  fetched: string[] = [];
  listCalls = 0;
  changeCalls = 0;
  /** Every `since` a delta was asked for. */
  sinces: DeltaSince[] = [];
  /** Offer `listChanges` at all. */
  deltas = true;
  /** Report removals in deltas (GitHub); false: only the full sync notices them. */
  reportsDeletes = true;
  /** Answer the next delta with `unavailable`. */
  unavailable: string | null = null;
  snapshots: Snapshot[] = [];
  /** Called on every list() and listChanges(), e.g. to advance a fake clock. */
  onList: () => unknown = () => undefined;
  listError: Error | null = null;
  fetchError: Error | null = null;

  put(id: string, content: string, version = "v1", path = `${id}.md`) {
    this.docs.set(id, { path, content, version });
  }

  private snap(): number {
    this.snapshots.push(
      new Map(
        [...this.docs].map(([id, d]) => [
          id,
          { path: d.path, version: d.version, bytes: Buffer.byteLength(d.content) },
        ]),
      ),
    );
    return this.snapshots.length - 1;
  }

  private ref(id: string, d: { path: string; version: string; bytes: number }): SourceDocumentRef {
    return { sourceId: id, path: d.path, title: id, version: d.version, bytes: d.bytes };
  }

  connector(): Connector {
    // Snapshot ordering by id, so pages are stable for a given cursor.
    const connector: Connector = {
      type: "linear",
      validate: async () => {},
      list: async (_ctx: ConnectorContext, cursor): Promise<ListPage> => {
        this.listCalls++;
        await this.onList();
        if (this.listError) throw this.listError;
        const seq = (cursor?.seq as number | undefined) ?? this.snap();
        const snapshot = this.snapshots[seq]!;
        const ids = [...snapshot.keys()].sort();
        const offset = (cursor?.offset as number | undefined) ?? 0;
        const documents = ids
          .slice(offset, offset + this.pageSize)
          .map((id) => this.ref(id, snapshot.get(id)!));
        const next = offset + this.pageSize;
        return {
          documents,
          cursor: next < ids.length ? { offset: next, seq } : null,
          deltaCursor: { seq },
        };
      },
      listChanges: async (_ctx, since, cursor): Promise<ChangesPage | DeltaUnavailable> => {
        this.changeCalls++;
        this.sinces.push(since);
        await this.onList();
        if (this.listError) throw this.listError;
        const from = this.snapshots[since.cursor?.seq as number];
        if (this.unavailable || !from) {
          const unavailable = this.unavailable ?? "no snapshot";
          this.unavailable = null;
          return { unavailable };
        }
        const seq = (cursor?.seq as number | undefined) ?? this.snap();
        const to = this.snapshots[seq]!;
        const changes: Array<{ id: string; gone: boolean }> = [];
        for (const id of new Set([...from.keys(), ...to.keys()])) {
          const a = from.get(id);
          const b = to.get(id);
          if (!b) changes.push({ id, gone: true });
          else if (!a || a.version !== b.version || a.path !== b.path)
            changes.push({ id, gone: false });
        }
        changes.sort((x, y) => x.id.localeCompare(y.id));
        const offset = (cursor?.offset as number | undefined) ?? 0;
        const page = changes.slice(offset, offset + this.pageSize);
        const next = offset + this.pageSize;
        return {
          upserts: page.filter((c) => !c.gone).map((c) => this.ref(c.id, to.get(c.id)!)),
          deletes: this.reportsDeletes ? page.filter((c) => c.gone).map((c) => c.id) : [],
          cursor: next < changes.length ? { offset: next, seq } : null,
          deltaCursor: { seq },
          complete: this.reportsDeletes,
        };
      },
      fetch: async (_ctx, ref): Promise<SourceDocument | null> => {
        if (this.fetchError) throw this.fetchError;
        this.fetched.push(ref.sourceId);
        const d = this.docs.get(ref.sourceId);
        return d ? { ...ref, path: d.path, version: d.version, content: d.content } : null;
      },
    };
    if (!this.deltas) delete connector.listChanges;
    return connector;
  }
}

export const silentLogger = createLogger("test", "error", {}, () => {});

export function engineDeps(
  db: Database,
  source: FakeSource,
  overrides: Partial<SyncDeps> = {},
): SyncDeps & { index: MemoryLibraryIndex; jobs: SyncJob[] } {
  const jobs: SyncJob[] = [];
  const index = (overrides.index as MemoryLibraryIndex | undefined) ?? new MemoryLibraryIndex();
  return {
    db,
    logger: silentLogger,
    index,
    connectorFor: () => source.connector(),
    enqueue: async (job) => {
      jobs.push(job);
    },
    encryptionKeys: [],
    sliceBudgetMs: 60_000,
    ...overrides,
    jobs,
  } as SyncDeps & { index: MemoryLibraryIndex; jobs: SyncJob[] };
}

export async function makeOrg(db: Database, name = "Org") {
  const id = crypto.randomUUID();
  await db
    .insert(schema.organizations)
    .values({ id, name, slug: `org-${id}`, createdAt: new Date() });
  return id;
}

export async function makeLibrary(
  db: Database,
  organizationId: string,
  values: Partial<typeof schema.libraries.$inferInsert> = {},
) {
  const [row] = await db
    .insert(schema.libraries)
    .values({
      organizationId,
      name: `lib-${crypto.randomUUID()}`,
      sourceType: "linear",
      embeddingProvider: "fake",
      embeddingModel: "fake",
      ...values,
    })
    .returning();
  return row!;
}
