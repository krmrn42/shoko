import type {
  Connector,
  ConnectorContext,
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

/** A source held in memory: what the fake connector lists and serves. */
export class FakeSource {
  docs = new Map<string, { path: string; content: string; version: string }>();
  pageSize = 2;
  fetched: string[] = [];
  listCalls = 0;
  /** Called on every list(), e.g. to advance a fake clock. */
  onList: () => unknown = () => undefined;
  listError: Error | null = null;
  fetchError: Error | null = null;

  put(id: string, content: string, version = "v1", path = `${id}.md`) {
    this.docs.set(id, { path, content, version });
  }

  connector(): Connector {
    // Snapshot ordering by id, so pages are stable for a given cursor.
    return {
      type: "linear",
      validate: async () => {},
      list: async (_ctx: ConnectorContext, cursor): Promise<ListPage> => {
        this.listCalls++;
        await this.onList();
        if (this.listError) throw this.listError;
        const ids = [...this.docs.keys()].sort();
        const offset = (cursor?.offset as number | undefined) ?? 0;
        const page = ids.slice(offset, offset + this.pageSize);
        const documents: SourceDocumentRef[] = page.map((id) => {
          const d = this.docs.get(id)!;
          return {
            sourceId: id,
            path: d.path,
            title: id,
            version: d.version,
            bytes: Buffer.byteLength(d.content),
          };
        });
        const next = offset + this.pageSize;
        return { documents, cursor: next < ids.length ? { offset: next } : null };
      },
      fetch: async (_ctx, ref): Promise<SourceDocument | null> => {
        if (this.fetchError) throw this.fetchError;
        this.fetched.push(ref.sourceId);
        const d = this.docs.get(ref.sourceId);
        return d ? { ...ref, path: d.path, version: d.version, content: d.content } : null;
      },
    };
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
