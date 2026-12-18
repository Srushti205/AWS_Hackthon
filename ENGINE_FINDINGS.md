# Engine findings

What came out of exercising the engine properly. The code was in good shape -
59 tests passing, clean contracts - so these are about what the tests were not
asking, not about broken arithmetic.

## 1. The default plan starves medicine at every centre

Under `even_spread_plan()` with the default commodity order, **every centre
runs fully short of medicine for the whole isolation**, while thousands of
tonnes of fodder sit as leftover.

| Commodity | Shortage-days | Leftover MT | Demand MT/month |
|---|---|---|---|
| rice, atta, kerosene, fodder | 0 | large | ~8,700 |
| **medicine** | **100% of isolation, everywhere** | 0 | **~3** |

Fodder outweighs medicine roughly 2,800 to 1 by mass, carries the *lowest*
criticality (1.5), and comes *before* medicine in `COMMODITIES`. It consumes
the weekly capacity and medicine never ships. Medicine carries the highest
criticality at 4.0.

Ordering the plan's commodities by criticality costs almost nothing in tonnage
and **cut total cost by 96%** on the curated scenarios, taking shortage to zero.

```python
by_criticality = tuple(sorted(COMMODITIES, key=lambda k: -CRITICALITY[k]))
plan = Plan(fractions, access_priority, safety_multiplier, by_criticality)
```

**Why no test caught it.** Every existing test checks mechanics - conservation,
allocation fairness, determinism - and all of them pass while this happens,
because nothing is broken arithmetically. `tests/test_outcomes.py` now asserts
on outcomes: that no commodity is universally short under a sane plan, and
that every commodity with demand actually moves.

## 2. Access prioritisation is currently inert

`access_priority` is the project's headline differentiator. It demonstrably
changes the allocation - raising week-0 tonnage to walk-in centres from 182 MT
to 483 MT - and then leaves the final score **identical to the last digit**,
across every value tried from 0.0 to 3.0.

It is not a timing artefact. The dispatch window truncates in 38 of 60 fixture
winters, so stock genuinely is cut off mid-plan. The cause is that the default
weekly capacity, `total_target / DEFAULT_CAPACITY_DIVISOR`, is generous enough
that everything shippable ships regardless of order, and the allocator's
redistribution passes equalise whatever the priority reordered.

On the curated scenarios it does move the number slightly (104.0M against
106.4M), which fits: capacity binds marginally there and not at all here.

**This needs resolving before the demo.** Either capacity should be calibrated
to a level where prioritisation bites, or the access weighting has to act
somewhere other than dispatch order - on what is stocked, not what is sent
first. As it stands, the differentiator is not doing any work.

## 3. Fixtures encoded a superseded closure distribution

The fixtures assumed a 69-day median closure and a mid-December-to-March
window. The fitted closure model now gives a **median near 35 days** over a
**1 November to 30 April** window, because Zojila closures have shortened
sharply as BRO's clearance capability improved.

Both are corrected. Anything tuned against the old fixtures was tuned for
closures twice as long as the model expects.

## 4. AAY entitlement was dead code in every test

The fixtures set `cards_aay` and `souls_npnh` to zero at every centre, so the
per-card branch of `foodgrain_kg_per_month` - 35 kg per AAY household, against
5 kg per person for PHH and NPHH - was never exercised. Fixtures now split the
population across all three categories.

## 5. Mean and CVaR disagree, which is the point

On the curated scenarios:

| Plan | Mean | CVaR@10% | Worst |
|---|---|---|---|
| criticality order, safety 1.0 | **71.4M** | 129.7M | **2,820M** |
| criticality order, safety 1.5 | 104.0M | **116.1M** | **116.1M** |

The thinner plan is 31% cheaper on average and fails catastrophically - a worst
case 24 times higher. The thicker plan's CVaR equals its worst case, meaning its
tail is flat: no catastrophic winter exists for it.

Note what is **not** claimed: that thinner is always cheaper on average. Against
a long-closure distribution it is worse on both. The durable claim is about the
tail, which is why `tests/test_risk.py` asserts CVaR's mathematical invariants
and `scripts/evaluate_plans.py` *reports* the plan comparison rather than
asserting it.

## 6. Shortage counted centres, not people - now fixed

A reviewer asked whether the access multiplier should also account for village
population, and warned against double-counting if demand already includes it.
Worth checking rather than assuming, so I checked.

**Demand scales with population. The shortage penalty did not.**

`simulate()` records `shortage_days` as `DAYS_PER_WEEK * gap / weekly` - a
*fraction* of requirement unmet times days. The division by `weekly` cancels
the population out exactly. Measured directly:

| Centre | Population | Monthly rice demand | shortage_days |
|---|---|---|---|
| small | 50 | 0.210 MT | **35.00** |
| big | 2,000 | 8.400 MT | **35.00** |

Forty times the people, forty times the demand, *identical* penalty. So the
double-counting the reviewer warned about was not a risk here: the measure is
constructed precisely so that it carries no population at all.

The consequence was serious. Access weighting gives a walk-in centre up to
7.0 against a road centre's 1.0, so the objective would protect a hamlet over a
town regardless of how many people lived in each:

| | hamlet, 50 people, 24h walk | town, 2,000 people, road | protects |
|---|---|---|---|
| before | 82,687,500 | 11,812,500 | **the hamlet** |
| after | 7,369,652 | 42,112,299 | **the town** |

**What was implemented.** `cost.py` now weights each centre's shortage by its
population relative to a reference centre, alongside the existing access and
criticality factors. The factor is relative rather than raw so that the mean
centre scores ~1.0 and `SHORTAGE_DAY_VALUE`, `LAMBDA_EXCESS` and
`LAMBDA_TRANSPORT` keep the calibration they already had. `breakdown()` also
reports raw `affected_person_days` and `people_affected`, which are the units
to put on a slide.

`shortage_days` itself is deliberately unchanged - keeping it a fraction is
what makes it comparable between centres. The weighting belongs in the policy
objective, not the physical measure, and a test guards against "fixing" it in
the wrong place.

**Honest limit: it does not yet change which plan wins.** Across the candidate
plans, costs move 17-22% but the ranking is identical. That is because those
plans differ in *how much* is stocked overall, not in *which centres* get
priority - and the one lever that does differ by centre, `access_priority`, is
inert (finding 2).

So findings 2 and 6 are the same problem seen twice: **the objective is now
correct about which centres matter, and the allocator still has no working
lever to act on it.** Fixing capacity calibration so access prioritisation
bites is what turns both into real decisions.

**Not implemented: essential facilities.** The reviewer also suggested
weighting hospitals, schools and emergency centres. That is sound, and the
hook is the same multiplication, but no facility data exists - A's centre table
has no such column, and nothing published gives it per sale centre. It needs a
`has_health_facility` flag per centre before it can be more than a guess.

## 7. The dead lever was a storage problem, not a capacity one

Finding 2 said `access_priority` was inert and guessed at transport capacity.
That guess was wrong. The cause was found by measuring instead.

**The plan targeted twice what the centres can physically hold.**

| | |
|---|---|
| Total planning target | 43,273.7 MT |
| Total storage capacity | 21,386.1 MT |
| Centres whose target exceeds their own shed | **303 of 404** |
| Stock with nowhere to go | **24,710.9 MT** |

`PLANNING_MONTHS` x `safety_multiplier` asks for 4.5 months of supply into
sheds holding nearer two. That 24,710.9 MT was being reported as
`undelivered_mt`, as though it were a logistics failure. It was not: there was
never anywhere to put it.

And it is exactly why prioritisation did nothing. Every centre wanted far more
than it could hold, so each simply filled to the brim every week - and eight
truncated weeks of transport (21,640 MT) was just enough to do that for all of
them (21,386 MT). With everyone filling regardless, the order was irrelevant.

**The fix.** Targets are clamped to storage, handed out in the plan's commodity
order so a centre short of space keeps its most critical goods and loses bulk
fodder first. The clamped tonnage is reported as `storage_limited_mt`, so the
constraint is visible rather than silent. Nothing is hidden by the relabelling:
an under-provisioned centre still runs short during isolation and still carries
the full shortage cost.

**`access_priority` now has an interior optimum**, which is what a real lever
looks like:

| access_priority | Score | People affected |
|---|---|---|
| 0.0 | 1,520,720,275 | 177,467 |
| **0.5** | **1,369,715,616** | **171,362** |
| 1.0 | 1,377,135,340 | 171,362 |
| 2.0 | 1,380,419,579 | 171,362 |

Some weighting protects the hard-to-reach; too much starves the many. The
differentiator is doing work now, and `scripts/evaluate_plans.py` sweeps it
rather than assuming a value.

## 8. Open: the cheapest plan leaves the most people short

Across the swept candidates, `safety 1.0` wins on both mean and CVaR while
leaving **196,030** people short at the 90th percentile - the worst of any
plan. `safety 1.5, access 0.25` leaves **162,727**, and costs more.

A thinner plan stocks less, so it incurs less excess penalty, and the objective
currently prefers that to the shortage it causes. That is a calibration
question between `SHORTAGE_DAY_VALUE` (25,000 per weighted shortage-day) and
`LAMBDA_EXCESS` (1,500 per leftover tonne), and it is the next thing to settle.

It matters for the pitch: a cost function that prefers the plan abandoning more
people is not yet expressing the policy the project claims to encode. The ratio
should be set from something defensible - what a day without rations actually
costs a household against what a tonne of carryover costs the department - not
tuned until the answer looks right.

## What is new here

- `engine/risk.py` - CVaR and tail ratio, with invariant tests
- `engine/load.py` - bridges A's curated tables to the dataclasses, ready for
  integration; its tests skip cleanly until A's branch is merged
- `scripts/evaluate_plans.py` - plan comparison on mean and CVaR, runs on
  fixtures standalone or on curated data when present
- `tests/test_outcomes.py`, `tests/test_risk.py`, `tests/test_load.py`

72 tests pass, 6 skip pending integration.
