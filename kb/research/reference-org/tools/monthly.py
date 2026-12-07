import json, collections, statistics, sys
R = json.load(open(sys.argv[1]))
months = sorted({m for r in R for m in r['stored_by_month_end']} | {d[:7] for r in R for d in r['daily_series']})
allm = collections.defaultdict(lambda: [0, 0, 0, 0])
for r in R:
    print(f"\n{r['repo']}: HEAD stored {r['stored_content_bytes']/1e6:.2f} MB")
    mon = collections.defaultdict(lambda: [0, 0, 0])
    for d, (w, c, n) in r['daily_series'].items():
        for i, x in enumerate((w, c, n)): mon[d[:7]][i] += x
    last = 0
    for m in months:
        last = r['stored_by_month_end'].get(m, last)
        w, c, n = mon.get(m, [0, 0, 0])
        if last or w: print(f"  {m}  stored {last/1e6:6.2f}  indexed {w/1e6:6.2f} / {c/1e6:6.2f}  docs {n:6d}")
        a = allm[m]; a[0] += last; a[1] += w; a[2] += c; a[3] += n
print("\nALL REPOS (last month partial)")
for m in months:
    a = allm[m]; print(f"  {m}  stored {a[0]/1e6:6.2f}  indexed {a[1]/1e6:6.2f} / {a[2]/1e6:6.2f}  docs {a[3]:6d}")
day = collections.Counter()
for r in R:
    for d, (w, c, n) in r['daily_series'].items():
        if d >= '2026-11-01': day[d] += w
v = sorted(day.values())
print(f"\nDaily since 2026-11-01: {len(v)} active days of 35; median {statistics.median(v)/1e3:.0f} KB; p90 {v[int(len(v)*.9)]/1e3:.0f} KB; max {v[-1]/1e3:.0f} KB")
