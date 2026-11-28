/**
 * Issue #109: a connection the database ends must not end the process. `pg` reports the loss
 * of a pooled connection as an `error` event; without a listener Node throws it, the process
 * exits, and Cloud Run answers 503 for every request in flight on that instance.
 */
import net from "node:net";
import { resetConfigForTests } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { sql } from "drizzle-orm";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, createDb, getDb, type Database } from "../src/client";
import { TEST_DATABASE_URL } from "../src/testing";

/** A second handle, to end the first one's backend the way the server side would. */
let admin: Database;
beforeAll(() => {
  admin = createDb({ url: TEST_DATABASE_URL, max: 1 });
});
afterAll(() => admin.$client.end());

/** What reached the process as an uncaught exception: the crash this file guards against. */
let uncaught: unknown[];
/** Settles at the first uncaught exception, so a crash fails the test instead of hanging it. */
let crashed: Promise<void>;
let onUncaught: (error: unknown) => void;
beforeEach(() => {
  uncaught = [];
  crashed = new Promise((resolve) => {
    onUncaught = (error) => {
      uncaught.push(error);
      resolve();
    };
  });
  process.prependListener("uncaughtException", onUncaught);
});
afterEach(() => {
  process.removeListener("uncaughtException", onUncaught);
});

let db: Database;
let lines: string[];
beforeEach(() => {
  lines = [];
  const logger = createLogger("db", "debug", {}, (line) => lines.push(line));
  db = createDb({ url: TEST_DATABASE_URL, max: 1, logger });
});
afterEach(() => db.$client.end());

const backendPid = async (handle: Pick<Database, "execute">) => {
  const { rows } = await handle.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
  return rows[0]!.pid;
};
const terminate = (pid: number) => admin.execute(sql`SELECT pg_terminate_backend(${pid})`);

/**
 * A TCP hop to the test Postgres that can drop every connection without a word, as a
 * network path or a pooler does. pg then says "Connection terminated unexpectedly", the
 * message in the production logs of issue #109.
 */
async function cuttableHop() {
  const target = new URL(TEST_DATABASE_URL);
  const sockets = new Set<net.Socket>();
  const server = net.createServer((inbound) => {
    const outbound = net.connect(Number(target.port || 5432), target.hostname);
    for (const socket of [inbound, outbound]) {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => {
        sockets.delete(socket);
        inbound.destroy();
        outbound.destroy();
      });
    }
    inbound.pipe(outbound).pipe(inbound);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = new URL(TEST_DATABASE_URL);
  url.hostname = "127.0.0.1";
  url.port = String((server.address() as net.AddressInfo).port);
  const cut = () => sockets.forEach((socket) => socket.destroy());
  return {
    url: url.toString(),
    cut,
    close: () => {
      cut();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

describe("createDb when the server ends a connection", () => {
  it("survives losing an idle connection, logs it once, and the next query succeeds", async () => {
    const pid = await backendPid(db);
    // The client went back to the pool idle. The pool drops it once it sees the loss.
    const removed = new Promise((resolve) => db.$client.once("remove", resolve));
    await terminate(pid);
    await removed;

    expect(uncaught).toEqual([]);
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(entry).toMatchObject({ severity: "WARN", service: "db" });
    expect(entry.message).toMatch(/idle database connection/i);
    // The error message only: pg attaches the client, and with it the connection
    // parameters, to the error it emits.
    expect(entry.error).toEqual(expect.any(String));
    expect(Object.keys(entry).sort()).toEqual(["error", "message", "service", "severity", "time"]);
    const password = new URL(TEST_DATABASE_URL).password;
    expect(lines[0]).not.toContain(TEST_DATABASE_URL);
    if (password) expect(lines[0]).not.toContain(password);

    // Same handle, a new connection.
    const next = await backendPid(db);
    expect(next).not.toBe(pid);
    expect(uncaught).toEqual([]);
  });

  it("survives an idle connection cut without a message from the server", async () => {
    const hop = await cuttableHop();
    const viaHop = createDb({
      url: hop.url,
      max: 1,
      logger: createLogger("db", "debug", {}, (line) => lines.push(line)),
    });
    try {
      const pid = await backendPid(viaHop);
      const removed = new Promise((resolve) => viaHop.$client.once("remove", resolve));
      hop.cut();
      await removed;

      expect(uncaught).toEqual([]);
      expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
        expect.objectContaining({
          severity: "WARN",
          error: "Connection terminated unexpectedly",
        }),
      ]);
      expect(await backendPid(viaHop)).not.toBe(pid);
    } finally {
      await viaHop.$client.end();
      await hop.close();
    }
  });

  it("survives losing a connection held by a transaction: the transaction fails, the next query succeeds", async () => {
    // A transaction holds its client checked out, outside the pool's idle listener; the
    // server can end it between two statements (the worker calls a source inside some).
    let held: pg.PoolClient | undefined;
    db.$client.once("acquire", (client) => (held = client));

    const transaction = db.transaction(async (tx) => {
      const pid = await backendPid(tx);
      const ended = new Promise((resolve) => held!.once("end", resolve));
      await terminate(pid);
      await Promise.race([ended, crashed]);
      await tx.execute(sql`SELECT 1`);
    });
    await expect(transaction).rejects.toThrow();

    expect(uncaught).toEqual([]);
    const { rows } = await db.execute<{ one: number }>(sql`SELECT 1 AS one`);
    expect(rows).toEqual([{ one: 1 }]);
    expect(uncaught).toEqual([]);
  });

  it("keeps serving when no logger is given (the default one is used)", async () => {
    const plain = createDb({ url: TEST_DATABASE_URL, max: 1 });
    try {
      const pid = await backendPid(plain);
      const removed = new Promise((resolve) => plain.$client.once("remove", resolve));
      await terminate(pid);
      await removed;
      expect(uncaught).toEqual([]);
      expect(await backendPid(plain)).not.toBe(pid);
    } finally {
      await plain.$client.end();
    }
  });

  it("guards the process-wide handle every service uses, logging at the configured level", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      DATABASE_URL: TEST_DATABASE_URL,
      DATABASE_POOL_MAX: "1",
      LOG_LEVEL: "warn",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
      WORKER_SHARED_SECRET: "test-worker-secret-0001",
    });
    resetConfigForTests();
    const written: string[] = [];
    const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    try {
      const shared = getDb();
      const pid = await backendPid(shared);
      const removed = new Promise((resolve) => shared.$client.once("remove", resolve));
      await terminate(pid);
      await removed;

      expect(uncaught).toEqual([]);
      expect(written.map((line) => JSON.parse(line) as unknown)).toEqual([
        expect.objectContaining({ severity: "WARN", service: "db" }),
      ]);
      expect(getDb()).toBe(shared);
      expect(await backendPid(shared)).not.toBe(pid);
    } finally {
      write.mockRestore();
      await closeDb();
      process.env = saved;
      resetConfigForTests();
    }
  });
});
