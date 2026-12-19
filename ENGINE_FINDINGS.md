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

## 9. The engine can now choose a plan, not just grade one

Until now the system could tell you whether a plan was good and could not tell
you which plan to use. `scripts/choose_plan.py` closes that.

**How it searches.** The commodity order is enumerated in full - all 120
permutations - on a small scenario sample, because it proved the
highest-leverage single choice and is cheap to screen. The continuous dials
are then fitted by coordinate descent.

The sixteen weekly fractions are **not** searched freely. Fifteen free
parameters is slow and produces a jagged week-by-week schedule nobody can
defend. Instead one parameter, `front_load`, tilts the schedule earlier or
later, so the answer comes out as advice a department can act on rather than
as a vector.

**The plan it chose** (on fixtures, 66 search winters, 44 held back):

| Setting | Value |
|---|---|
| Dispatch schedule | 89% of tonnage in the first 8 weeks |
| Safety multiplier | 1.0 |
| Access priority | 0.15 |
| Load order | atta, medicine, kerosene, rice, fodder |

| Measured on | CVaR@10% | Mean | People short (p90) |
|---|---|---|---|
| Search winters | 616,129,627 | 262,416,465 | 110,224 |
| **Held-out winters** | **546,838,279** | **239,271,895** | **111,090** |

Against the baselines on the held-out winters it is **68.5% better** than the
even-spread criticality plan and **90.1% better** than the default.

**It is not overfitted.** The winters are themselves a random draw, so tuning
hard against one draw finds the plan that suits those particular winters. The
search therefore sees only 60% of them and the result is reported on the rest.
CVaR on unseen winters came in 11.2% *below* the search set, so the plan
generalises rather than fitting the sample.

**Heavy front-loading is the headline.** The season opens on 1 September and a
closure is possible from November, so sending early is close to free and the
optimum only flattens once storage binds. The first grid stopped at 1.5 and
the search pinned to the ceiling; it now reports when a dial lands on the end
of its range rather than presenting an edge as an optimum.

## 10. It returns quantities, not settings

Four dial settings do not load a truck. `engine/schedule.py` turns the chosen
plan into **3,806 consignments across 404 centres**, each with a date, a
commodity and a tonnage, written to `dispatch_schedule.csv`.

Every centre also gets a plain-language account of its allocation: what it was
given, what drove its priority, and what stopped it getting more.

```
Invented centre 95 (centre-0095), Changthang
  861 people, road access, difficulty weight 1.0
  Allocated 54.5 MT of a 89.3 MT target (61% filled)
  Prioritised on: its share of outstanding need (0.53% of the total). The
    access difficulty term led, and its access weight of 1.0 (road) is below
    the 1.8 average, so access moved stock away from it
  Limited by: store is full: it received everything that fits, but 112.9 MT
    of its demand exceeds 89.3 MT of storage
```

This is built from the dispatch that actually ran, via an optional trace, not
from a replay - so the schedule cannot drift from the simulation behind it, and
a test asserts the tonnages reconcile.

Two reporting bugs were caught writing it. A road centre was described as
"prioritised on difficulty of access" because its access term was arithmetically
the larger, when its low weight was in fact costing it stock; the comparison is
now against the average centre rather than against zero. And 316 centres were
reported fully stocked while only 146 reported no constraint, because the two
measured different targets. Both now have tests.

## 11. Still missing, honestly scoped

**Live updates during the season.** The plan is chosen once from forecast
scenarios and never revised. A real deployment needs to re-plan as the season
progresses: current weather, actual closures, what has really been delivered,
and an alert when a planned dispatch is at risk. The engine is already shaped
for this - rerunning the search with the remaining weeks and current stock as
the starting point is the natural form - but nothing of it is built.

**Historical validation.** Backtesting the recommended plan against real
winters would be the strongest possible evidence, and it is **partly blocked by
a data gap, not by effort**. Comparing predicted requirements against actual
consumption needs real offtake, and AePDS is unreachable by every route tried
(see `DATA_SOURCES.md`). What *can* be done without it: replay the eight
reconstructed historical closures through the chosen plan and compare shortage
days, transport cost and leftover against the department's fixed-calendar
baseline. That is worth doing and is not yet done.

**Geographic risk map.** The data for it now exists - every centre carries a
fill rate, a constraint and an access weight, and `dispatch_schedule.csv` joins
to coordinates in A's centre table. Rendering it is D's job.

## 12. Feasibility floors, and what they reveal

Ranking plans on one number treats every plan as acceptable. A plan can be
cheap precisely because it abandons a few centres, and nothing in the search
objected. `FeasibilityRules` adds floors a plan must clear before cost is
considered at all.

**The defaults are a starting position, not a finding.** They were chosen to
be defensible and should be replaced with whatever the department will sign:

| Floor | Default | Why that number |
|---|---|---|
| Days a centre may be short of food | 14 | Two weeks is already generous against a legal NFSA entitlement |
| Days a centre may be without medicine | 7 | Highest criticality, ~3 MT for all of Ladakh; going without is a planning failure, not a trade-off |
| Share of people left short | 10% | — |
| Transport budget | none | Set one when the budget is known |

Rules are tested at the 90th percentile across scenarios, so they must hold in
nine winters out of ten. Requiring them in the single worst winter leaves
nothing feasible.

**Most plans fail them, and that is the finding.** A representative plan
breaks two floors: a centre goes 51 days short of food against a limit of 14,
and 85% of people are left short against a limit of 10%. When nothing clears
the floors the search says so plainly and returns the nearest miss, rather
than quietly presenting the cheapest rule-breaker as a recommendation.

Either the floors are stricter than the system can currently meet, or they are
wrong. Both are worth knowing before a demo, and the honest answer is probably
the first: it is the same under-provisioning that findings 7 and 8 describe,
now stated as a service standard instead of a cost.

## 13. Comparison, explanation and sensitivity

**Why one plan beat another.** The comparison now reports shortage days, worst
single centre for food and for medicine, leftover tonnage, transport cost and
centres short, alongside mean and CVaR. Two plans with similar cost can differ
entirely in whether shortage is spread thinly or concentrated on a few places,
and the single score hid that.

**What drove one centre's allocation.** Each explanation now names the
population and criticality factors as well as need and access:

```
  Valued in the objective at: 1.6x the average centre on population,
    4.0x on access difficulty
  Commodity priority: a shortage of medicine is priced 2.7x a shortage of
    fodder, and medicine is loaded first under this plan
```

**What happens if an official changes a setting.** `sensitivity()` moves each
dial one step either way and reports the cost. Officials will not accept a
number from a black box and leave it alone, nor should they. A setting whose
neighbours barely move the numbers is one they can set to taste; a sharp one is
worth arguing about. On the test run, access priority moved the objective by
less than 0.1% in either direction while front-load moved it by 3.3% - so the
argument worth having is about dispatch timing, not access weighting.

## 14. Commodity priorities are now something you set, not something you edit

There were already two ways a commodity could be prioritised, and they do
different jobs. Both are worth knowing about separately.

**Criticality** is how dearly a shortage is *priced*. Medicine 4.0, rice and
atta 3.0, kerosene 2.0, fodder 1.5 - so a day without medicine costs 2.7 times
a day without fodder in the objective.

**Load order** is what gets *sent first* when transport or storage is scarce.
This is the one that caused finding 1: fodder loading ahead of medicine
starved every centre of medicine while the pricing said medicine mattered most.
Pricing something highly does nothing if it never leaves the depot.

The gap was that criticality lived as a hardcoded dict in `types.py`. Changing
how much a medicine shortage matters meant editing source, which is the wrong
place for it - those numbers are a departmental judgement, not a constant of
the code.

**What changed.** Every scoring path now takes an optional override, defaulting
to the existing values, so nothing moves unless asked:

```bash
python scripts/choose_plan.py --criticality "medicine=12,fodder=0.6"
```

Weights are validated rather than trusted: a missing commodity is rejected, and
so is a zero or negative weight, which would make a shortage free or actively
rewarded.

**Load order can also be mandated rather than discovered.** A department may
simply rule that medicine loads first, and that should not be rediscovered by
search every run:

```bash
python scripts/choose_plan.py --pin medicine
```

Pinning narrows the search from 120 orders to 24, and to 6 with two pinned.
Every remaining candidate is still a full permutation, so nothing is dropped -
only the front is fixed.

**Reordering by criticality is not automatic, and should not be.** The search
still evaluates orders on cost, because the best load order is not always the
criticality order: a bulk commodity sent early can be cheaper to move than the
same tonnage sent late, and that trade is real. Pinning is how a mandate
overrides the search, rather than the search quietly assuming one.

## 15. Dropping the weekly transport ceiling changes nothing

The fleet is not being modelled for now, so the weekly transport ceiling is
switched off by default. `WEEKLY_CAPACITY_LIMIT = False` in `simulate.py`
turns it back on, and an explicit `week_capacity_mt` still wins either way.
The logic was kept rather than deleted, because the ceiling is real in the
field and will matter once haulage is costed properly.

**Measured before and after, the numbers are identical to the last digit.**

| front_load | peak single week | ceiling on | ceiling off | change |
|---|---|---|---|---|
| 1.0 | 9.8% of tonnage | 1,126,741,150 | 1,126,741,150 | 0.0% |
| 4.0 | 23.7% | 947,731,890 | 947,731,890 | 0.0% |
| 8.0 | **41.3%** | 913,234,799 | 913,234,799 | 0.0% |

The last row is the telling one. The old ceiling allowed 25% of the total in
any week, and front_load 8.0 tries to push 41.3% through the first week -
comfortably over the limit - and still nothing moves.

**Because storage binds first, everywhere.** A centre cannot receive more than
its remaining headroom, and the sum of headroom across Ladakh is far below
either the weekly budget or the plan's own schedule. The haulage ceiling never
got a chance to bite. This is the same constraint as findings 7 and 12, showing
up a third time.

So the simplification is free: nothing in the current results depended on the
transport ceiling. It also means that if the fleet is modelled properly later,
the place to start is **storage capacity per centre**, not trucks - until a
centre can hold more, more haulage buys nothing.

**Two things were deliberately left in place.** Transport is still costed per
tonne-kilometre with the walk-in premium, so remote centres are still expensive
to serve. And consignments still take a week to reach a road or track centre
and two to reach a walk-in one, so a late dispatch can still be stranded by an
early closure. Removing either would change what the objective means, rather
than simply dropping a constraint.

**Side observation worth chasing.** front_load 8.0 scores better than 4.0
(913M against 948M) and 8.0 is the top of the grid, so the search is pinning
again. The optimum may be "send everything in week one", limited only by
storage. That is worth confirming before anyone presents a front-load figure
as the recommendation.

## 16. The default priorities now say why they are what they are

The weights existed; the reasoning did not. `CRITICALITY` was a bare dict in
`types.py`, so the numbers that decide how much worse a medicine shortage is
than a fodder shortage had no stated justification anywhere - unlike the
feasibility floors, which were written down and argued for.

The values are unchanged. What is new is that each one now carries its reason,
in the code, where someone can disagree with it:

| Commodity | Weight | Why |
|---|---|---|
| medicine | 4.0 | Harm in days, no substitute, and a cut-off centre cannot be reached to fix it. Smallest commodity by mass, so protecting it costs almost nothing in tonnage |
| rice | 3.0 | Staple food, a legal NFSA entitlement, harm over weeks |
| atta | 3.0 | Equal to rice because they substitute: a household short of one can eat more of the other |
| kerosene | 2.0 | Heating and cooking - see the open question |
| fodder | 1.5 | Livestock, not people. Severe economic harm, and a livelihood in herding areas, but not a household going without food. Also the heaviest commodity, so a high weight crowds out everything else |

`DEFAULT_LOAD_ORDER` is derived from these rather than written out separately,
so the two cannot drift apart.

**Open question: kerosene may be underweighted for Ladakh.** At -20C a
household without heating fuel is in danger on a timescale closer to medicine
than to food, which argues for 3.0 or higher. It was left at 2.0 deliberately
rather than changed quietly: every figure measured so far rests on these
weights, and this is a policy judgement rather than a modelling one. Try it
with `--criticality kerosene=3`.

**Overrides are always declared.** Every run prints the set in force and
whether it is the default:

```
commodity priorities: medicine 4, rice 3, atta 3, kerosene 2, fodder 1.5  (default)
commodity priorities: medicine 4, rice 3, atta 3, kerosene 3, fodder 1.5  (OVERRIDDEN: kerosene 2->3)
```

A run that quietly used something other than the documented default would
produce numbers nobody could reproduce. The tests assert the ordering - people
above livestock, rice equal to atta - rather than the exact values, because
the ordering is the claim and the numbers are a starting position.

## 17. CORRECTION: several earlier findings were fixture artefacts

Everything in findings 1 to 16 was measured on synthetic fixtures, because the
branches were kept apart. A's real data is now loaded, and it does not agree.

| | Fixtures | Real data |
|---|---|---|
| Centres whose target exceeds their shed (safety 1.0) | 303 of 404 | **4 of 404** |
| Planning target against total storage | 2.0x over | **0.4x** |
| People left short under the chosen plan | ~110,000 | **0** |
| Meets the feasibility floors | no, 2 breached | **yes** |

**What this overturns.** Finding 7 said storage binds everywhere and that this
was why `access_priority` was inert. Finding 12 said no plan could meet a
reasonable service standard. Both were artefacts of fixture storage being far
too small. On real figures there is ample storage, nobody goes short, and the
chosen plan is feasible.

Finding 1 - fodder starving out medicine - does not reproduce either. The
mechanism is real and the test still guards it, but it only bites when
capacity binds, and on real data it does not.

**What survives.** Finding 6 (population weighting) was a correctness fix and
stands regardless. Finding 15 (the transport ceiling never binds) holds on
both. The storage clamp from finding 7 is still right as a piece of modelling
even though it rarely activates now.

**The honest caveat.** Per-centre storage is synthesised in both datasets -
nobody publishes shed sizes, and A's figures scale storage to ration-card
counts at roughly 1.25 MT per card. So "storage does not bind" is a conclusion
about that assumption, not about Ladakh. It is a more defensible assumption
than the fixtures used, which is all that can be claimed.

**What the real problem turns out to be.** With shortage near zero, cost is
almost entirely transport (52.7M) and leftover stock (19,199 MT). The question
is no longer "who do we have to let go short" but "how little can we stock and
still cover the closure". That is a better problem to have and a much easier
one to defend.

## 18. The plan chosen on real data

| Setting | On fixtures | On real data |
|---|---|---|
| Dispatch schedule | 89% in the first 8 weeks | **54% in the first 8 weeks** |
| Safety multiplier | 1.0 | **1.2** |
| Access priority | 0.15 | **0.0** |
| Load order | atta first | rice, kerosene, atta, medicine, fodder |

Feasible, no breaches, nobody short. CVaR 92.6M on the search set and 92.6M on
the held-out winters - almost identical, so it generalises.

The settings differ from the fixture answer in every respect, which is the
point of integrating: a plan tuned on fixtures would have been wrong in all
four dials. Access priority falls to zero because nothing is scarce enough to
need rationing, and the heavy front-loading disappears because there is no
rush when everything fits.

## 19. The historical backtest

`scripts/backtest_history.py` replays the eight reconstructed Zojila closures.
Averaged across them:

| Plan | Shortage days | People short | Leftover MT | Transport | Total |
|---|---|---|---|---|---|
| Official calendar (30 Nov - 15 Apr) | 28,393 | 95,032 | 14,466 | 62,686,986 | 3,373,315,226 |
| Flat three months, default order | 44,240 | 87,775 | 5,898 | 42,667,385 | 4,592,176,532 |
| Flat three months, criticality order | 30,468 | 87,149 | 5,898 | 42,667,385 | 2,726,761,148 |
| **Chosen by the optimiser** | **19,068** | 87,149 | 9,179 | 51,501,615 | **1,703,320,880** |

**49.5% cheaper than the department's current approach**, with 36.6% less
leftover stock and 17.8% less transport.

**The per-winter detail matters more than the average:**

| Winter | Days | Shortage days | People short |
|---|---|---|---|
| 2017-18 | 117 | 28,287 | 232,398 |
| 2018-19 | 164 | 122,230 | 232,398 |
| 2019-20 | 95 | 2,027 | 232,398 |
| 2020-21 | 75 | 0 | 0 |
| 2021-22 | 73 | 0 | 0 |
| 2022-23 | 68 | 0 | 0 |
| 2023-24 | 34 | 0 | 0 |
| 2024-25 | 33 | 0 | 0 |

The plan covers every winter from 2020-21 onward completely, and fails on the
two long old ones. That is not a flaw to hide: it is sized for the modern
closure regime, and 2018-19's 164 days is more than twice anything seen in the
last five years. State it before a judge finds it.

**What the backtest does not prove.** Demand is the NFSA statutory
entitlement, not measured offtake, because AePDS is unreachable. So this shows
how the plans would have coped with the closures that happened, not what
actually happened.

## 20. Mid-season replanning

`engine/replan.py` does two things.

**The alert** needs no optimisation and could run daily. Given a revised
closure date it reports which planned consignments would now arrive too late.
Already-dispatched cargo is excluded, because it cannot be recalled and
flagging it is noise rather than an alert.

| Revised closure | Consignments at risk | Tonnage |
|---|---|---|
| Week 14 | 1,238 | 5,249 MT |
| Week 11 | 2,450 | 10,692 MT |
| Week 9 | 3,258 | 14,506 MT |
| Week 7 | 4,040 | 18,325 MT |

**The revision** re-chooses the plan for the remaining weeks, starting from
the stock actually on the ground rather than from zero. Both the old plan and
the revised one are scored from the same starting position, so the improvement
figure is what replanning bought rather than an artefact.

A revision is only adopted if it beats the plan it replaces. Churn in a depot
has a real cost the objective cannot see, so a different answer is not
automatically a better one.

Replanning cannot un-send a consignment and cannot beat the calendar. The
earlier it runs the more it is worth, which is the argument for running it
continuously rather than once.

## What is new here

- `engine/risk.py` - CVaR and tail ratio, with invariant tests
- `engine/load.py` - bridges A's curated tables to the dataclasses, ready for
  integration; its tests skip cleanly until A's branch is merged
- `scripts/evaluate_plans.py` - plan comparison on mean and CVaR, runs on
  fixtures standalone or on curated data when present
- `tests/test_outcomes.py`, `tests/test_risk.py`, `tests/test_load.py`

72 tests pass, 6 skip pending integration.
