#!/usr/bin/env python3
"""One team on a flat monthly price: Shoko's monthly cost and margin by stored and re-indexed GB.

For the Team tier of kb/billing-model.md (D33): $20 a team a month, adding stops at the
1 GB cap, and re-indexing past an allowance a month waits for the next month. Prints a
grid of stored GB x GB re-indexed a month, the cost of agent operations up to the MCP
rate limits, and how long a full import takes to repay. Unit costs come from simulate.py
(kb/unit-economics.md, central case); every library syncs every 5 minutes, which costs a
fixed amount per library a month whatever its size (kb/unit-economics.md, "with deltas").

  team_at_cap.py [--price 20] [--cap 1] [--devs 8] [--ops 176] [--libraries 5]
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from simulate import COST, op_cost  # noqa: E402

SECONDS_A_MONTH = 30 * 86_400
ORG_RATE_PER_S = 5  # packages/mcp-tools/src/rate-limit.ts, DEFAULT_ORG_RATE_LIMIT, sustained
DELTA_LIBRARY_MONTH = 0.15  # kb/unit-economics.md, "with deltas": $0.09-0.20 a library a month at 5 minutes
LIVE_CHURN = 32.1 / 69.7  # reference org, re-indexed a month at 5-minute sync / stored (research/reference-org.md)


def month_cost(price: float, stored: float, indexed: float, ops_mo: float, libraries: int) -> float:
    fees = 0.30 + 0.036 * price if price else 0.0
    return (stored * COST["store_gb_mo"] + indexed * COST["index_gb"] + ops_mo * op_cost(stored)
            + libraries * DELTA_LIBRARY_MONTH + fees)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--price", type=float, default=20.0)
    ap.add_argument("--cap", type=float, default=1.0, help="stored GB at which adding stops")
    ap.add_argument("--devs", type=int, default=8)
    ap.add_argument("--ops", type=float, default=176, help="agent operations per developer per day")
    ap.add_argument("--libraries", type=int, default=5)
    a = ap.parse_args()
    ops_mo = a.devs * a.ops * 30
    cols = sorted({0.032, 0.1, 0.25, 0.5, a.cap, 2 * a.cap})
    rows = sorted({0.07, round(a.cap / 10, 3), round(a.cap / 2, 3), a.cap})
    print(f"${a.price:.0f} team, {a.devs} developers x {a.ops:.0f} ops/day, {a.libraries} libraries "
          f"syncing every 5 minutes: monthly cost, margin")
    print(f"(the reference org stores 0.07 GB and re-indexes 0.032 GB a month at 5-minute sync, "
          f"{LIVE_CHURN:.0%} of what it stores)")
    print("stored GB | " + " | ".join(f"re-indexed {c:5.3f} GB/mo" for c in cols))
    for s in rows:
        cells = []
        for c in cols:
            cost = month_cost(a.price, s, c, ops_mo, a.libraries)
            cells.append(f"${cost:6.2f} {1 - cost / a.price:5.0%}   " if a.price else f"${cost:6.2f}         ")
        print(f"{s:9.2f} | " + " | ".join(cells))
    print()
    for s in (0.07, a.cap):
        for label, n in (("measured", ops_mo), ("upper bound 587/dev/day", a.devs * 587 * 30),
                         ("org rate limit, sustained", ORG_RATE_PER_S * SECONDS_A_MONTH)):
            print(f"operations at {s:4.2f} GB, {label:26s} {n / 1e6:6.2f} M/month: ${n * op_cost(s):7.2f}")
    print()
    imp = a.cap * COST["index_gb"]
    for c in (LIVE_CHURN * a.cap, 0.5 * a.cap, a.cap):
        if not a.price:
            break
        margin = a.price - month_cost(a.price, a.cap, c, ops_mo, a.libraries)
        repay = f"{imp / margin:.1f} months" if margin > 0 else "never"
        print(f"{a.cap:g} GB imported (${imp:.2f} once), then {c:.2f} GB/mo re-indexed: "
              f"${margin:.2f}/month left, import repaid in {repay}")


if __name__ == "__main__":
    main()
