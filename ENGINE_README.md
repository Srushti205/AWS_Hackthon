# Winter supply resilience engine

A pure Python/NumPy library for evaluating a stocking plan against one winter.
Requires Python 3.11 or later. The package performs no file, network, or logging
operations and has no CLI. All fixture data is invented and must never be quoted
as real.

Install with `python -m pip install -e ".[test]"`, then run `python -m pytest -q`.
If NumPy and pytest are already installed, tests run directly from this directory.

```python
from engine import simulate, score, breakdown
from engine.demand import build_demand_table
from engine.fixtures import toy_case
from engine.plan import build_access_weights, even_spread_plan

centres, winter = toy_case()
monthly_demand = build_demand_table(centres)
weights = build_access_weights(centres)
outcome = simulate(
    even_spread_plan(1.0), winter, centres,
    demand=monthly_demand, access_weights=weights,
)
print(score(outcome))
print(breakdown(outcome))
```

The package-root public API is `Winter`, `Centre`, `Plan`, `Outcome`, `simulate`,
`score`, and `breakdown`. Helper functions live in their specified modules. Call
`engine.plan.is_legal` when validating candidate plans. Inputs are constructed
objects with unique centre IDs, complete monthly-demand/access tables when
supplied, nonnegative physical quantities, and the specified access classes.

Reuse monthly demand and access weights across scenarios. Planning targets are
monthly demand × three months × safety multiplier; winter duration is used only
for isolation consumption. Isolation uses `max(1, round(duration_days / 7))`
weeks, as specified, so a 69-day winter consumes 70 modelled days of supplies.
Kerosene is in kilolitres but counts against storage and vehicle capacity as MT.
Shortage days are summed over centre/commodity pairs, not distinct calendar days.
Costs retain the specification's units; no currency is assumed.

`Outcome.total_target_mt` records the full planned target. `undelivered_mt` includes
both stranded shipments and unsent target stock. Every run conserves the target:
`delivered_mt + undelivered_mt == total_target_mt` within numerical tolerance.
The simulator charges transport for dispatched cargo, including late cargo.
Arrivals exactly on the closure date fail to arrive. Eligible arrivals after the
16-week dispatch window still land. No pre-closure consumption is modelled.

## Specification interpretations

The supplied DOCX still contained the older greedy allocation and dispatched-only
conservation rules when re-read. This implementation follows the user's subsequent
corrections to chunks 3, 4, 6, and the Outcome contract:

- Allocation normalizes priority scores into proportional shares. Each centre's
  grant is capped by outstanding need and available storage. Freed budget is
  redistributed using the original scores among uncapped centres, for at most
  three total passes; any remainder stays unspent. Commodity order controls how
  each centre's grant is filled. Identical demands split scarce capacity equally
  at zero access priority, and intermediate priorities smoothly change shares.
- A week-zero closure yields zero delivered cargo and the full target as
  undelivered cargo. Unsent stock incurs no transport charge. The score formula
  and breakdown keys remain as originally specified; the new target field is
  available on Outcome.

Other modelling clarifications:

- Storage is reserved for eligible shipments in transit. Considering only
  landed stock would allow overlapping two-week deliveries to exceed capacity.
- Toy IDs differ so dictionary keys remain unique. Every other non-access field
  is identical. Zero-demand fixtures set households to zero as well as population,
  because fodder and kerosene demand is household-based.
- Missing fixture distribution settings are explicitly named synthetic constants:
  the invented season is 2026–27, closure dates span December 15 to March 5,
  duration has lognormal median 69 days and log-space sigma 0.45, and generated
  residents are assigned to PHH. Seeded arithmetic quantiles avoid random APIs
  and global state. Coordinates and administrative names are synthetic placeholders.
- The baseline can deliver its full target only when storage is sufficient.
  The toy fixture has enough storage; some larger synthetic settlements do not.

Core domain constants are grouped in `engine/demand.py` (entitlements and
assumptions), `engine/plan.py` (allocation), `engine/simulate.py` (timing and
transport), `engine/cost.py` (score weights), and `engine/types.py` (commodities,
criticality, and AAY population estimate). Synthetic settings live in
`engine/fixtures.py`.

## Verification

All 59 tests passed. `python -m pytest -q` runs the contracts, hand-calculated demand and score checks,
proportional allocation and capped redistribution, closure boundaries, storage,
target conservation, determinism, and performance tests.

The scalar reference remains available as `engine.simulate.simulate_naive`.
Equivalence covers 20 fabricated winters against 100 centres for three plans,
including mixed access priority and reversed commodity order. All sparse output
quantities, costs, scores, and target totals must agree within an absolute `1e-6`.

Before vectorisation, cProfile measured dispatch/allocation at approximately 93%
of runtime and isolation at 7% (20 calls, 404 centres). The scalar median was
14.742 ms. Allocation remains in Python; isolation operates on NumPy grids.
The final combined suite measured the vectorised benchmark at 13.786 ms, below
the 50 ms requirement. These measurements reflect this machine and vary with load;
vectorisation is not assumed to improve total latency when dispatch dominates.
Run `python -m pytest -q -s tests/test_perf.py` to display a fresh median over
20 calls after one warm-up, with demand and access weights precomputed.
