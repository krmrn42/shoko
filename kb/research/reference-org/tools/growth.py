#!/usr/bin/env python3
"""An organization that grows by teams: Shoko's cost and margin under several price models.

Each team that joins brings an import (its sources, indexed at once), its developers and
their agents' operations, and from then on grows and churns its content. Costs per unit
come from simulate.py (kb/unit-economics.md central case). Teams can be isolated (one
search namespace each, so a query scans only its team's index) or share one namespace.

  growth.py [--end-gb 5] [--teams 5] [--devs 8] [--ops 176] [--churn 0.32] [--months 24]
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from simulate import COST, op_cost  # noqa: E402

STRIPE = lambda revenue: 0.30 + 0.036 * revenue if revenue else 0.0  # [P 6]


# Price models: f(teams, stored_gb, months_active) -> monthly price. Placeholders to compare.
PRICES = {
    "today: $5/GB-month, $5 minimum": lambda t, gb: max(5.0, 5.0 * gb),
    "flat org: $20": lambda t, gb: 20.0,
    "per team: $10/team": lambda t, gb: 10.0 * t,
    "per team: $20/team": lambda t, gb: 20.0 * t,
    "per team: $20/team, 1 GB/team incl., $5/GB over": lambda t, gb: 20.0 * t + 5.0 * max(0.0, gb - 1.0 * t),
    "per team: $30/team": lambda t, gb: 30.0 * t,
}


def run(args, price, isolated: bool) -> dict:
    join = [round(i * args.months / args.teams) for i in range(args.teams)]  # month each team joins
    first = 0.0697  # the reference org's documentation today (GB)
    organic = 0.0089  # new text per team per month, measured (GB)
    import_gb = max(0.0, (args.end_gb - first - organic * sum(args.months - j for j in join)) / max(1, args.teams - 1))
    team_gb: list[float] = []
    tot = {"cost": 0.0, "rev": 0.0, "store": 0.0, "index": 0.0, "ops": 0.0, "fees": 0.0}
    rows = []
    for m in range(args.months):
        imported = 0.0
        for j in join:
            if j == m:
                size = first if not team_gb else import_gb
                team_gb.append(size)
                imported += size
        churned = sum(g * args.churn for g in team_gb)
        team_gb = [g + organic for g in team_gb]
        stored = sum(team_gb)
        teams = len(team_gb)
        indexed = imported + churned + organic * teams
        ops_mo = teams * args.devs * args.ops * 30
        if isolated:
            ops_cost = sum(args.devs * args.ops * 30 * op_cost(g) for g in team_gb)
        else:
            ops_cost = ops_mo * op_cost(stored)
        rev = price(teams, stored)
        c = {"store": stored * COST["store_gb_mo"], "index": indexed * COST["index_gb"], "ops": ops_cost,
             "fees": STRIPE(rev)}
        cost = sum(c.values())
        for k, v in c.items():
            tot[k] += v
        tot["cost"] += cost
        tot["rev"] += rev
        rows.append((m + 1, teams, stored, indexed, cost, rev))
    return {"rows": rows, **tot, "import_gb": import_gb}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--end-gb", type=float, default=5.0)
    ap.add_argument("--teams", type=int, default=5)
    ap.add_argument("--devs", type=int, default=8, help="developers per team [A]")
    ap.add_argument("--ops", type=float, default=176, help="agent operations per developer per day [M]")
    ap.add_argument("--churn", type=float, default=0.32, help="share of stored text re-indexed per month")
    ap.add_argument("--months", type=int, default=24)
    ap.add_argument("--shared", action="store_true", help="one namespace for all teams")
    ap.add_argument("--detail", help="print month by month for the price model containing this text")
    args = ap.parse_args()
    r0 = run(args, PRICES["flat org: $20"], not args.shared)
    last = r0["rows"][-1]
    print(f"{args.teams} teams x {args.devs} developers, {args.ops:.0f} ops/dev/day, churn {args.churn:.0%}/month, "
          f"{'shared' if args.shared else 'isolated'} search; each new team imports {r0['import_gb']:.2f} GB; "
          f"month {last[0]}: {last[2]:.2f} GB stored, {last[3]:.2f} GB indexed")
    print(f"cost over {args.months} months ${r0['cost']:.0f}: storage {r0['store'] / r0['cost']:.0%}, "
          f"indexing {r0['index'] / r0['cost']:.0%}, operations {r0['ops'] / r0['cost']:.0%}, Stripe {r0['fees'] / r0['cost']:.0%} "
          f"(Stripe varies with the price)\n")
    print(f"{'price model':52s} {'revenue':>8s} {'cost':>8s} {'margin':>7s} {'m24 price':>9s} {'m24 cost':>8s} {'m24 margin':>10s} {'worst month':>11s}")
    for name, price in PRICES.items():
        r = run(args, price, not args.shared)
        m24 = r["rows"][-1]
        worst = min(r["rows"], key=lambda x: x[5] - x[4])
        print(f"{name:52s} {r['rev']:8.0f} {r['cost']:8.0f} {1 - r['cost'] / r['rev']:7.0%} {m24[5]:9.2f} "
              f"{m24[4]:8.2f} {1 - m24[4] / m24[5]:10.0%} {'m%d %+.0f' % (worst[0], worst[5] - worst[4]):>11s}")
        if args.detail and args.detail in name:
            for row in r["rows"]:
                print("   m%-3d teams %d  stored %6.2f GB  indexed %5.2f GB  cost %7.2f  price %7.2f" % row)


if __name__ == "__main__":
    main()
