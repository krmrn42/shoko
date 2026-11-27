/**
 * How many password hashes of one kind run at once in a process, and in what order the
 * rest go (third and fourth review of PR #97).
 *
 * Better Auth verifies a password with `node:crypto` scrypt, on libuv's thread pool: four
 * threads by default, shared with file and DNS work. A burst of checks must not take all
 * of it, so at most `atOnce` run and the rest wait here, in memory, holding nothing.
 *
 * The wait is fair between sessions: when a slot frees, the next to run is taken from the
 * session that has waited longest since it last ran one (round robin), not from one queue
 * for everyone. One person's many requests, or one attacker's many sessions, then delay a
 * bystander's single check by about one hash per session waiting, not by every request in
 * the queue.
 */
export class HashGate {
  private running = 0;
  /** Per session, in the order sessions take their turn (a Map keeps insertion order). */
  private readonly waiting = new Map<string, (() => void)[]>();

  constructor(private readonly atOnce: number) {}

  /** Run `hash` for `session` when a slot is free; the slot is returned whatever happens. */
  async run<T>(session: string, hash: () => Promise<T>): Promise<T> {
    if (this.running < this.atOnce) this.running++;
    else {
      await new Promise<void>((resolve) => {
        const queue = this.waiting.get(session);
        if (queue) queue.push(resolve);
        else this.waiting.set(session, [resolve]);
      });
    }
    try {
      return await hash();
    } finally {
      this.next();
    }
  }

  /** Hand the freed slot to the session whose turn it is, or give it back. */
  private next(): void {
    const turn = this.waiting.entries().next().value;
    if (!turn) {
      this.running--;
      return;
    }
    const [session, queue] = turn;
    const resume = queue.shift()!;
    // The session goes to the back of the turn order if it has more waiting.
    this.waiting.delete(session);
    if (queue.length > 0) this.waiting.set(session, queue);
    resume();
  }
}
