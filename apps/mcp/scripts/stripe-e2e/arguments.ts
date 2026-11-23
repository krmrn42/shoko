/**
 * The command line of scripts/e2e-stripe-test.sh. Decided before anything is read or
 * started: an argument the script does not know must not begin a ten-minute run that
 * replaces the stack and leaves records in Stripe.
 */
export const USAGE = `Usage: scripts/e2e-stripe-test.sh [--cleanup [--all]] [--help]

  (no argument)    the whole run against Stripe test mode, about 10 minutes
  --cleanup        only delete what runs that died left in Stripe: marked customers and
                   test clocks older than two hours. A run that is going on is younger and
                   is left alone.
  --cleanup --all  delete every marked customer and test clock, whatever its age. This
                   ends any run in progress on the same Stripe account: only when you
                   know there is none.
  --help           this text

The test key is named, never passed: STRIPE_TEST_KEY_FILE (a file holding only the key, or
a dotenv file), or STRIPE_TEST_KEY_ENV (the name of an environment variable holding it);
by default the file ~/.config/shoko/stripe-test-key. See kb/dev-guide.md, "Stripe test-mode run".`;

export type Command =
  | { kind: "run" }
  | { kind: "cleanup"; all: boolean }
  | { kind: "help" }
  | { kind: "refused"; message: string };

export function parseArguments(args: readonly string[]): Command {
  const known = new Set(["--cleanup", "--all", "--help", "-h"]);
  const unknown = args.filter((a) => !known.has(a));
  if (unknown.length) {
    return { kind: "refused", message: `Unknown argument: ${unknown.join(" ")}` };
  }
  if (new Set(args).size !== args.length) {
    return { kind: "refused", message: "An argument is given twice." };
  }
  if (args.includes("--help") || args.includes("-h")) return { kind: "help" };
  const all = args.includes("--all");
  if (args.includes("--cleanup")) return { kind: "cleanup", all };
  if (all) return { kind: "refused", message: "--all only goes with --cleanup." };
  return { kind: "run" };
}

/** What `--cleanup` may delete: with a limit unless `--all` was asked for. */
export function cleanupAgeLimit(
  command: { all: boolean },
  staleAfterSeconds: number,
): { olderThanSeconds?: number } {
  return command.all ? {} : { olderThanSeconds: staleAfterSeconds };
}
