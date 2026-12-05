#!/usr/bin/env python3
"""Shoko's cost per GB stored, per GB indexed and per search operation, by scenario.

Four observed numbers describe one customer:
  stored_gb      text kept at the start (the first sync indexes all of it)
  added_gb_mo    text indexed per month after that (new documents + changed ones)
  growth_gb_mo   the part of added_gb_mo that is new, so stored grows by it each month
  ops_day        search/grep/glob/read calls per day; retrieved_gb_day their result size

Scenarios multiply them: A observed, B 2x indexing, C 2x stored, D 2x searches, and any
combination. Each runs month by month for --months, and reports Shoko's cost split into
storage, indexing, operations and egress, and the cost per unit.

Every cost input is tagged as in kb/unit-economics.md: [P] published price, [M] measured,
[A] assumed. Change them in COST below.
"""
from __future__ import annotations

import argparse
import itertools
import json

COST = {
    # storage: 3 GB-equivalent per GB of text (vectors, content, attributes) x $0.33 [A 11, P 1]
    "store_gb_mo": 1.00,
    # one-time indexing per GB of text: embedding 385M tokens x $0.02/M + 4 GB written x $1 [A/P, central]
    "index_gb": 11.70,
    # per operation: Cloud Run ~0.3 s at $0.0000253/s [A D5, P 7]
    "op_cpu_s": {"search": 0.3, "grep": 1.0, "glob": 0.2, "read": 0.2},
    "cpu_s": 0.0000253,
    # turbopuffer query: $1/PB scanned, at least 1.28 GB; the namespace is ~3x the text [P 3, A 11]
    "tpuf_per_gb_scanned": 1e-6,
    "tpuf_min_gb": 1.28,
    "ns_factor": 3.0,
    # query embedding: ~50 tokens x $0.02/M (search only) [A, P 5]
    "query_embed": 50 * 0.02e-6,
    # egress to the internet per GB returned [A: GCP premium tier, not verified]
    "egress_gb": 0.12,
}
# Share of operations by tool, from how agents call them [A until the usage script's data].
OP_MIX = {"search": 0.20, "grep": 0.30, "glob": 0.08, "read": 0.42}  # observed 58% search-like, 41% read, 1% list


def op_cost(stored_gb: float) -> float:
    """Average cost of one MCP operation for a library of this size."""
    scanned = max(COST["tpuf_min_gb"], stored_gb * COST["ns_factor"])
    per_query = scanned * COST["tpuf_per_gb_scanned"]
    total = 0.0
    for tool, share in OP_MIX.items():
        c = COST["op_cpu_s"][tool] * COST["cpu_s"] + per_query
        if tool == "search":
            c += per_query + COST["query_embed"]  # hybrid: vector + full-text query
        total += share * c
    return total


def plan_price(plan_gb: float) -> float:
    """Monthly price of a prepaid plan of plan_gb (keep N GB, index N GB a month).

    TODO(owner): the tier curve is a pricing decision. This placeholder is the example from
    the discussion: $5 minimum, $5/GB to 1 GB, falling to $4/GB at 10 GB and $3/GB at 100 GB.
    """
    if plan_gb <= 1:
        return 5.0
    if plan_gb <= 10:
        return 5.0 + (plan_gb - 1) * (40 - 5) / 9
    return 40.0 + (plan_gb - 10) * (300 - 40) / 90


def run(base: dict, mult: dict, months: int) -> dict:
    stored = base["stored_gb"] * mult["stored"]
    growth = base["growth_gb_mo"] * mult["stored"] * mult["index"]
    edits = (base["added_gb_mo"] - base["growth_gb_mo"]) * mult["stored"] * mult["index"]
    ops_mo = base["ops_day"] * 30 * mult["ops"]
    ret_mo = base["retrieved_gb_day"] * 30 * mult["ops"]
    tot = {"store": 0.0, "index": 0.0, "ops": 0.0, "egress": 0.0, "fees": 0.0,
           "gb_mo": 0.0, "gb_indexed": 0.0, "n_ops": 0.0, "revenue": 0.0}
    rows = []
    for m in range(months):
        indexed = (stored if m == 0 else 0.0) + growth + edits
        stored_end = stored + growth
        avg_stored = (stored + stored_end) / 2 if m else stored_end
        c = {
            "store": avg_stored * COST["store_gb_mo"],
            "index": indexed * COST["index_gb"],
            "ops": ops_mo * op_cost(avg_stored),
            "egress": ret_mo * COST["egress_gb"],
        }
        plan = max(stored_end, growth + edits)  # month 1's import fits a plan of N = stored
        rev = plan_price(plan)
        c["fees"] = 0.30 + 0.036 * rev  # Stripe card 2.9% + $0.30, Billing 0.7% [P 6]
        rows.append({"month": m + 1, "stored_gb": stored_end, "indexed_gb": indexed,
                     **c, "cost": sum(c.values()), "plan_gb": plan, "price": rev})
        for k in c:
            tot[k] += c[k]
        tot["gb_mo"] += avg_stored
        tot["gb_indexed"] += indexed
        tot["n_ops"] += ops_mo
        tot["revenue"] += rev
        stored = stored_end
    cost = tot["store"] + tot["index"] + tot["ops"] + tot["egress"] + tot["fees"]
    return {
        "rows": rows,
        "total_cost": cost,
        "per_gb_month": tot["store"] / tot["gb_mo"],
        "per_gb_indexed": tot["index"] / tot["gb_indexed"],
        "per_op": (tot["ops"] + tot["egress"]) / tot["n_ops"] if tot["n_ops"] else 0,
        "per_1k_ops": 1000 * (tot["ops"] + tot["egress"]) / tot["n_ops"] if tot["n_ops"] else 0,
        "share": {k: tot[k] / cost for k in ("store", "index", "ops", "egress", "fees")},
        "revenue": tot["revenue"],
    }


SCENARIOS = {"A": {}, "B": {"index": 2}, "C": {"stored": 2}, "D": {"ops": 2}}


def combos():
    for r in range(1, 5):
        for names in itertools.combinations("ABCD", r):
            if "A" in names and r > 1:
                continue
            m = {"stored": 1, "index": 1, "ops": 1}
            for n in names:
                for k, v in SCENARIOS[n].items():
                    m[k] *= v
            yield "+".join(names), m


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True, help="JSON with the four numbers")
    ap.add_argument("--months", type=int, default=24)
    ap.add_argument("--scale", type=float, default=1.0, help="multiply volumes (stored, added)")
    ap.add_argument("--ops-scale", type=float, default=1.0, help="multiply searches and retrieved")
    ap.add_argument("--detail", help="print month-by-month rows for one scenario, e.g. B+C")
    args = ap.parse_args()
    base = json.load(open(args.base))
    for k in ("stored_gb", "added_gb_mo", "growth_gb_mo"):
        base[k] *= args.scale
    base["ops_day"] *= args.ops_scale
    base["retrieved_gb_day"] *= args.ops_scale

    print(f"base: stored {base['stored_gb']:.3f} GB, indexed {base['added_gb_mo']:.3f} GB/mo "
          f"(new {base['growth_gb_mo']:.3f}), {base['ops_day']:.0f} ops/day, "
          f"{base['retrieved_gb_day'] * 1000:.1f} MB/day retrieved; {args.months} months\n")
    hdr = (f"{'scen':8s} {'cost':>9s} {'$/GB-mo':>8s} {'$/GB idx':>8s} {'$/1k ops':>8s} "
           f"{'store':>6s} {'index':>6s} {'ops':>6s} {'fees':>6s} {'m1 cost':>8s} {'m12 cost':>8s} "
           f"{'revenue':>8s} {'margin':>7s}")
    print(hdr)
    for name, m in combos():
        r = run(base, m, args.months)
        s = r["share"]
        rows = r["rows"]
        m12 = rows[min(11, len(rows) - 1)]["cost"]
        margin = 1 - r["total_cost"] / r["revenue"] if r["revenue"] else 0
        print(f"{name:8s} {r['total_cost']:9.2f} {r['per_gb_month']:8.2f} {r['per_gb_indexed']:8.2f} "
              f"{r['per_1k_ops']:8.4f} {s['store']:6.0%} {s['index']:6.0%} {s['ops']:6.0%} "
              f"{s['fees']:6.0%} {rows[0]['cost']:8.2f} {m12:8.2f} {r['revenue']:8.2f} {margin:7.0%}")
        if args.detail == name:
            detail = rows
    if args.detail:
        print(f"\n{args.detail}, month by month")
        print(f"{'m':>3s} {'stored':>8s} {'indexed':>8s} {'store$':>8s} {'index$':>8s} {'ops$':>8s} "
              f"{'egress$':>8s} {'cost':>8s} {'plan GB':>8s} {'price':>8s}")
        for row in detail:
            print(f"{row['month']:3d} {row['stored_gb']:8.3f} {row['indexed_gb']:8.3f} {row['store']:8.3f} "
                  f"{row['index']:8.3f} {row['ops']:8.3f} {row['egress']:8.3f} {row['cost']:8.3f} "
                  f"{row['plan_gb']:8.3f} {row['price']:8.2f}")


if __name__ == "__main__":
    main()
