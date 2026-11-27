import { describe, expect, it } from "vitest";
import { HashGate } from "../src/hash-gate";

/** A hash that finishes when told to; `started` says in which order they began. */
function work(started: string[]) {
  const finish = new Map<string, (value: string) => void>();
  const hash = (name: string) => () =>
    new Promise<string>((resolve) => {
      started.push(name);
      finish.set(name, resolve);
    });
  const done = async (name: string) => {
    finish.get(name)!(name);
    // Let the gate hand the slot on.
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { hash, done };
}

describe("the gate in front of password hashes", () => {
  it("runs at most the given number at once, and the rest in turn", async () => {
    const started: string[] = [];
    const { hash, done } = work(started);
    const gate = new HashGate(2);
    const all = ["a", "b", "c", "d"].map((name) => gate.run("one-session", hash(name)));
    await new Promise((resolve) => setImmediate(resolve));
    expect(started).toEqual(["a", "b"]);
    await done("a");
    expect(started).toEqual(["a", "b", "c"]);
    await done("b");
    await done("c");
    await done("d");
    expect(await Promise.all(all)).toEqual(["a", "b", "c", "d"]);
  });

  it("is fair between sessions: one session's many waiting requests do not stand in front of another's one", async () => {
    const started: string[] = [];
    const { hash, done } = work(started);
    const gate = new HashGate(1);
    const all = [
      gate.run("attacker-1", hash("a1")),
      // Waiting, in this order of arrival: five of one session, two of another, then one
      // bystander.
      ...["a2", "a3", "a4", "a5", "a6"].map((name) => gate.run("attacker-1", hash(name))),
      ...["b1", "b2"].map((name) => gate.run("attacker-2", hash(name))),
      gate.run("bystander", hash("me")),
    ];
    await new Promise((resolve) => setImmediate(resolve));
    for (let i = 0; i < 9; i++) await done(started.at(-1)!);
    await Promise.all(all);
    // One from each session in turn; the bystander ran third, not ninth.
    expect(started).toEqual(["a1", "a2", "b1", "me", "a3", "b2", "a4", "a5", "a6"]);
  });

  it("gives the slot back when a hash fails", async () => {
    const gate = new HashGate(1);
    await expect(
      gate.run("s", async () => {
        throw new Error("scrypt failed");
      }),
    ).rejects.toThrow("scrypt failed");
    // Also with others waiting behind the failing one.
    const order: string[] = [];
    const failing = gate.run("s", async () => {
      order.push("fails");
      throw new Error("again");
    });
    const next = gate.run("t", async () => order.push("next"));
    await expect(failing).rejects.toThrow("again");
    await next;
    expect(order).toEqual(["fails", "next"]);
    expect(await gate.run("u", async () => "free")).toBe("free");
  });
});
