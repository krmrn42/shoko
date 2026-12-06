#!/usr/bin/env python3
"""One team on a flat monthly price: Shoko's monthly cost and margin by stored and re-indexed GB.

For the Team tier of kb/billing-model.md (D33): $20 a team a month, adding stops at 5 GB
stored. Prints a grid of stored GB x GB re-indexed a month, the cost of agent operations
up to the MCP rate limits, and how long a full import takes to repay. Unit costs come
from simulate.py (kb/unit-economics.md, central case).

  team_at_cap.py [--price 20] [--devs 8] [--ops 176]
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from simulate import COST, op_cost  # noqa: E402

SECONDS_A_MONTH = 30 * 86_400
ORG_RATE_PER_S = 5  # packages/mcp-tools/src/rate-limit.ts, DEFAULT_ORG_RATE_LIMIT, sustained


def month_cost(price: float, stored: float, indexed: float, ops_mo: float) -> float:
    fees = 0.30 + 0.036 * price
    return stored * COST["store_gb_mo"] + indexed * COST["index_gb"] + ops_mo * op_cost(stored) + fees


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--price", type=float, default=20.0)
    ap.add_argument("--devs", type=int, default=8)
    ap.add_argument("--ops", type=float, default=176, help="agent operations per developer per day")
    a = ap.parse_args()
    ops_mo = a.devs * a.ops * 30
    cols = (0.022, 0.1, 0.25, 0.5, 1.0, 2.0)
    print(f"${a.price:.0f} team, {a.devs} developers x {a.ops:.0f} ops/day: monthly cost, margin")
    print("stored GB | " + " | ".join(f"re-indexed {c:5.3f} GB/mo" for c in cols))
    for s in (0.07, 0.5, 1.0, 2.0, 5.0):
        cells = []
        for c in cols:
            cost = month_cost(a.price, s, c, ops_mo)
            cells.append(f"${cost:6.2f} {1 - cost / a.price:5.0%}   ")
        print(f"{s:9.2f} | " + " | ".join(cells))
    print()
    for s in (0.07, 5.0):
        for label, n in (("measured", ops_mo), ("upper bound 587/dev/day", a.devs * 587 * 30),
                         ("org rate limit, sustained", ORG_RATE_PER_S * SECONDS_A_MONTH)):
            print(f"operations at {s:4.2f} GB, {label:26s} {n / 1e6:6.2f} M/month: ${n * op_cost(s):7.2f}")
    print()
    imp = 5 * COST["index_gb"]
    for c in (0.022, 0.25, 0.5, 1.0):
        margin = a.price - month_cost(a.price, 5.0, c, ops_mo)
        repay = f"{imp / margin:.0f} months" if margin > 0 else "never"
        print(f"5 GB imported (${imp:.2f} once), then {c} GB/mo re-indexed: ${margin:.2f}/month, repaid in {repay}")


if __name__ == "__main__":
    main()
