# Experiments

One row per experiment. One hypothesis each, one metric, a cost. Decision is scale, change or stop; a stopped experiment says why in the result.

| Id | Hypothesis | Channel | Cost | Metric | Result | Decision |
|---|---|---|---|---|---|---|
| E-01 | Disclosed AI-written how-to articles on dev.to bring search readers | dev.to | $0 | Reads, reactions, search traffic to the articles | Not run: `post-validator` FAIL on dev.to's AI guidelines before any upload (2026-11-28) | Stop pending N-22 |
| E-00 | Baseline: no experiment has run | none | $0 | see [metrics.md](metrics.md) | not measured yet | n/a |
