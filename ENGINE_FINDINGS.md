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

## 21. Policy set: waste is acceptable, shortage is not

The calibration question in finding 8 has been answered by decision rather
than by analysis, which is the right way round - it was always a judgement
about values, not a modelling problem.

**What changed.** Every shortage floor is now zero: no centre goes short of
food, none goes without medicine, nobody is left short at all. A plan that
breaks any of those is rejected whatever it saves. `SHORTAGE_DAY_VALUE` rose
from 25,000 to 100,000 so the objective points the same way as the floors
rather than pulling against them - a food shortage-day now costs 300,000
after criticality, about three times a whole season's surplus at an average
centre. Waste is a tiebreaker between acceptable plans, not a competitor to
feeding people.

`LAMBDA_EXCESS` is unchanged at 1,500 and no transport ceiling was added.
Capping spend would quietly reintroduce the trade the policy rules out.

## 22. What "no shortage" actually costs, and what blocks it

**At the 90th percentile it is free.** Zero shortage is reached at every
safety multiplier from 1.0 to 2.6.

**Across every scenario it is not**, and the reason is not what it looked
like. Measured over 400 winters:

| Safety multiplier | Winters with any shortage | Worst winter | Worst people short |
|---|---|---|---|
| 1.0 | 10 / 400 | 30,312 days | 232,398 |
| 1.2 | 9 / 400 | 711 days | 212,710 |
| **1.5** | 10 / 400 | **110 days** | **2,895** |
| 2.0 | 14 / 400 | 151 days | 4,764 |
| 2.6 | 23 / 400 | 213 days | 7,875 |

**Stocking more makes shortage more frequent, not less.** Past 1.5 the count
rises, because a larger target is more tonnage to move through the same 16
weeks, so more of it is stranded when the pass shuts early. Severity still
falls sharply from 1.0 to 1.5 - the worst winter goes from everyone short to
2,895 people - which is why 1.5 is the turning point rather than the extreme.

Dispatching earlier helps and then stops helping:

| front_load | Tonnage in first 4 weeks | Winters with shortage |
|---|---|---|
| 0.3 | 28% | 10 / 400 |
| 1.5 | 41% | 7 / 400 |
| 4.0 | 67% | **5 / 400** |
| 28.0 | 100% | **5 / 400** |

Five winters in 400 are left, and sending literally everything in week one
does not touch them.

## 23. Seven sheds, 60 tonnes: the thing worth telling the department

The five winters no plan can cover are all long closures, and in every one of
them **every centre that runs short is storage-limited**. They receive
everything that fits. The shed is simply too small.

`storage_gap()` names them:

| Closure length | Centres that cannot hold enough | People | Extra storage needed |
|---|---|---|---|
| 60 days | 0 | 0 | 0 MT |
| 80 days | 0 | 0 | 0 MT |
| **106 days** | **7** | **2,338** | **60 MT** |

| Centre | Circle | People | Has | Needs | Gap | Covers |
|---|---|---|---|---|---|---|
| Nyoma SC 020 | Nyoma | 308 | 68 MT | 86 MT | 18 MT | 72 days |
| Nyoma SC 013 | Nyoma | 332 | 78 MT | 93 MT | 15 MT | 76 days |
| Nyoma SC 012 | Nyoma | 220 | 50 MT | 61 MT | 11 MT | 73 days |
| Kharnak | Nyoma | 141 | 33 MT | 39 MT | 6 MT | 76 days |
| Koyul | Nyoma | 838 | 230 MT | 234 MT | 4 MT | 88 days |
| Tsaga | Nyoma | 179 | 46 MT | 50 MT | 3 MT | 84 days |
| Durbuk SC 015 | Durbuk | 320 | 70 MT | 73 MT | 3 MT | 86 days |

Every one is on the Changthang plateau, and the whole gap is **60 tonnes of
storage**. One modest shed, correctly sited, would make zero shortage
achievable in every scenario the model produces.

That is the most useful thing the engine has produced. It is not a stocking
recommendation at all - it is a construction recommendation, and it came out
of asking what stops the policy being met rather than out of optimising
against it.

**The caveat stands.** Per-centre storage is synthesised at roughly 1.25 MT
per ration card; nobody publishes shed sizes. The method holds and the named
centres are real, but the 60 MT figure needs checking against actual capacity
before anyone acts on it.

## 24. The plan the policy chooses

| Setting | Before the policy | Under no-shortage |
|---|---|---|
| Dispatch schedule | 54% in the first 8 weeks | **50% / 50%, an even spread** |
| Safety multiplier | 1.2 | **1.5** |
| Access priority | 0.0 | 0.0 |
| Load order | rice, kerosene, atta, medicine, fodder | kerosene, rice, atta, medicine, fodder |

**Feasible, no breaches. Nobody short of food, nobody without medicine,
nobody short at all** at the 90th percentile, with 26,381 MT of leftover
stock - which the policy says is an acceptable price.

Safety rose from 1.2 to 1.5, exactly the turning point finding 22 identified.
The engine did not need telling; it found it once shortage was priced
properly.

**One output reads worse than it is.** The schedule report says all 404
centres are constrained, "pass closed first". That is true and it is fodder:
loaded last, it is the overflow that gets stranded when the pass shuts, while
food and medicine arrive in full. The worked example shows it plainly -
Kargyak receives 100% of its medicine, rice, atta and kerosene, and 77% of
its fodder. Under this policy that is the correct trade, but the summary line
counts any shortfall as a constraint and should distinguish critical goods
from the overflow.

**Access priority stays at zero**, as it has throughout on real data. With
enough storage and enough weeks, nothing is scarce enough to ration, so
weighting by difficulty buys nothing. It matters in the scenarios where
supply is tight, which on this data are rare.

## 25. Cutting the waste: safety 1.18 with front-loading

Asked to reduce surplus while keeping the no-shortage rule, the search over
safety multiplier and dispatch timing found a plan that is better on every
measure at once, not a trade.

| | Current (safety 1.5, even spread) | Tuned (safety 1.18, front-load 2.0) |
|---|---|---|
| Leftover stock | 25,909 MT | **19,233 MT** |
| Human food left over | 4,032 MT | **2,838 MT** |
| Worst winter, people short | 15,916 | **2,338** |
| Cost of the surplus | 38,863,904 | **28,849,385** |

**26% less waste, 30% less food carried over, and a worst case seven times
smaller.** Nothing was given up for it.

**Why front-loading mattered more than stock.** Dispatching earlier is what
protects the tail: at safety 1.2 an even spread leaves 225,296 people short
in the worst winter, and the same plan with front-load 2.0 leaves 2,338.
Sending sooner, not sending more, is what covers an early closure. Past
front-load 2.0 there is no further gain, only surplus - 4.0 and 8.0 add
tonnage and change nothing.

**Why 1.18 is a floor and not a preference.** The planning target is three
months times the safety multiplier, and the longest sampled closure is 106
days:

| Safety | Days covered | Worst winter, people short |
|---|---|---|
| 1.14 | 103 | 232,398 |
| 1.16 | 104 | 232,398 |
| **1.18** | **106** | **2,338** |
| 1.20 | 108 | 2,338 |
| 1.30 | 117 | 2,338 |

The cliff sits exactly where cover stops reaching the longest closure. Below
it the worst winter empties every centre; above it nothing improves and the
surplus grows by roughly 500 MT per 0.02 of multiplier.

`minimum_safety_multiplier()` derives this rather than hardcoding it:

    safety = longest_closure_days / (planning_months x 30)

So if A's closure model is refitted and predicts shorter closures, the plan
sizes itself down without anyone retuning it. A `margin` argument adds
headroom for a closure longer than any sampled, which is a judgement about
how far the scenario set can be trusted rather than something the data
settles.

**The residual 2,338 people are the seven Changthang sheds** from finding 23.
No multiplier reaches them, because the building is the constraint. 60 MT of
storage does.

## 26. It now finds the tuned plan by itself

Finding 25 was reached by hand. The optimiser could not reach it, and the
reason was neither the objective nor the method:

**The grid did not contain the answer.** The best safety multiplier is 1.178
and the grid stepped 1.0 to 1.2 to 1.5. Front-load 2.0 was missing too. The
objective preferred the tuned plan all along - 90.96M against 116.13M, 22%
better - it simply had no point to evaluate it at.

**Two fixes, both structural rather than more compute.**

The grid is now seeded with the derived floor. Since `minimum_safety_multiplier`
follows from the longest closure, it belongs in the search by construction
rather than by somebody noticing afterwards. The floor, and a little above it,
are added each run.

Coordinate descent runs to convergence instead of a fixed two passes. The
dials interact - a lower safety multiplier only pays once dispatch is
front-loaded enough to protect the tail - so two passes stopped about 4%
short, heading the right way and out of iterations.

**The search now walks there on its own:**

```
sizing floor from the 106-day worst closure: safety 1.178
  sweep 1: safety_multiplier -> 1.354   cvar 111,208,416
  sweep 1: front_load        -> 0.3     cvar 104,305,489
  sweep 2: safety_multiplier -> 1.237   cvar  97,515,888
  sweep 2: front_load        -> 0.6     cvar  94,895,158
  sweep 3: safety_multiplier -> 1.178   cvar  90,085,269
  converged after 4 sweeps
```

It lands on the floor exactly, at 90,085,269 - marginally better than the
hand-tuned plan - and 90,795,633 on winters it never saw, 0.8% apart, so it
generalises.

**What this changes.** The tuning is no longer a number in a document that
someone must remember to apply. Refit A's closure model, change the demand
rules, add centres, and the plan re-sizes itself.

**Still unsettled, and worth saying plainly:**

- `LAMBDA_EXCESS` at 1,500 per tonne prices leftover as if it were lost.
  Grain keeps, especially at these temperatures, so most of it is carryover
  rather than waste and the true figure is a holding cost. Too high makes the
  engine stingier than the policy intends.
- `SHORTAGE_DAY_VALUE` at 100,000 was raised to stop the objective fighting
  the zero-shortage floors. Timing turned out to be the lever, not price, so
  it may now be doing little.
- `access_priority` still reports sitting at the end of its range, and still
  lands on 0.0 on real data. Nothing is scarce enough to ration.
- The chosen load order puts medicine third. The screen keeps the default as
  a candidate now, so this is a real preference rather than noise, but it has
  not been explained.
- `PLANNING_MONTHS` is fixed at 3.0 and has never been questioned. Only the
  product of it and the safety multiplier matters, so splitting the coverage
  into two numbers is arbitrary.

## 27. CORRECTION: the 26% waste saving was partly undersizing

Finding 25 reported safety 1.18 cutting waste 26% with no cost. That figure
was wrong, and the reason is worth recording.

**1.18 came from the longest closure in a 140-winter subsample, which was 106
days. Across all 10,000 scenarios the longest is 125 days.** So the plan was
sized to survive a winter shorter than the worst one the model actually
produces, and part of the "saving" was simply carrying too little.

**The maximum of a small sample is noise.** Ten random draws of 84 winters
from the same 10,000 gave longest closures of 68, 84, 68, 93, 125, 90, 90,
84, 88 and 82 days - a factor of nearly two. Sizing from a subsample gives a
different plan each run for reasons unconnected to Ladakh.

`minimum_safety_multiplier` is now always called on the full scenario set and
the floor is passed into the search, rather than being recomputed from
whichever half the search happened to get.

## 28. What the excess actually is, correctly sized

| Plan | Leftover | Share of what was sent | Human food | Worst winter, people short |
|---|---|---|---|---|
| Original: safety 1.5, even spread | 25,909 MT | 70% | 4,032 MT | 15,916 |
| **Sized to the worst case (1.389), front-load 2.0** | **24,359 MT** | **69%** | **3,618 MT** | **2,895** |
| Sized to the 99th percentile (0.878), front-load 2.0 | 11,614 MT | 52% | 1,719 MT | **232,398** |

The honest saving against the original is **6% of total leftover and 10% of
human food**, not 26%. What the tuning really bought was the **worst case,
down from 15,916 people to 2,895** - a five-fold improvement for a small
reduction in surplus.

Composition is unchanged: **about 82% of the leftover is fodder.** Human food
is 3,618 MT of the 24,359.

**The real decision is the third row.** Sizing to the 99th percentile instead
of the worst case more than halves the waste - 11,614 MT against 24,359 - and
in one winter in a hundred leaves all 232,398 people short. That is not a
modelling question. It is the department deciding whether the rarest winters
are worth provisioning for, and `quantile` on `minimum_safety_multiplier`
exposes it as a single number rather than burying it.

Under the stated policy - waste is acceptable, shortage is not - the worst
case is the consistent choice, and 24,359 MT is its price.

**And leftover is not loss.** Grain keeps, especially at these temperatures,
so most of this carries into the next season. `LAMBDA_EXCESS` charges 1,500 a
tonne as though it were written off, which overstates the cost of a policy
that deliberately accepts surplus. That remains the most consequential
unexamined number in the system.

## 29. Leftover stock is now priced in tiers, not at a flat rate

A flat 1,500 a tonne said the ten-thousandth leftover tonne cost the same as
the first. That is wrong in both directions, and fixing it was the right call.

**A little carryover is nearly free.** Grain keeps for a year, Ladakh is cold
and dry, and stock still in the shed in April is eaten the following winter.
Its real cost is shelf space, handling and money tied up - not the value of
the food.

**A lot of carryover is worse than linear.** Past what a centre can work
through in a season it displaces next year's intake, occupies space the next
plan needs, and does start to spoil.

| Portion of the surplus | Rate | Reasoning |
|---|---|---|
| Up to 1 month of that centre's demand | 200 | Holding cost; this will simply be used |
| 1 to 3 months | 800 | Displaces next season's intake |
| Beyond 3 months | 2,500 | More than a year's buffer; real spoilage |

**Two design choices worth stating.**

Tiers are measured against *each centre's own monthly requirement*, not an
absolute tonnage. Twenty tonnes spare at a large centre is a rounding error;
at Kharnak it is most of a year. Pricing by tonnage alone would punish small
remote centres for holding a sensible buffer.

They are brackets, not true steps - each rate applies only to the portion of
the surplus inside it, like tax bands. A real step function makes one tonne
either side of a boundary cost wildly different amounts, so the chosen plan
jumps around on sampling noise. The marginal rate rises and never falls,
which a test asserts.

**The resulting curve**, for a centre needing 10 MT a month:

| Leftover | Months of cover | Tiered | Old flat rate | Effective per tonne |
|---|---|---|---|---|
| 10 MT | 1.0 | 2,000 | 15,000 | 200 |
| 20 MT | 2.0 | 10,000 | 30,000 | 500 |
| 50 MT | 5.0 | 68,000 | 75,000 | 1,360 |
| 100 MT | 10.0 | 193,000 | 150,000 | 1,930 |

It crosses the old flat rate at roughly four months of surplus: cheaper below,
dearer above. That is the shape the policy wanted all along.

**Effect on the numbers.** Across 250 scenarios, tiering cuts the measured
cost of a plan by 19 to 23%, because most surplus sits in the first few
months where it was being badly overcharged. The preferred plan did not move
in this test - safety 1.2 wins under both - but the accounting is now honest
about what surplus actually costs, and the engine no longer argues against
the buffer the policy asks it to carry.

**One caveat on that test.** The 250 winters used do not contain the 125-day
closure that sets the floor across all 10,000, which is why 1.2 looks
sufficient there. Sized against the full set the floor is 1.389. This is the
same sampling trap as finding 27 and is worth remembering whenever a result
comes from a subset.

Set `TIERED_EXCESS = False` to return to the flat rate, and a hand-built
Outcome with no demand attached still falls back to it, so nothing that
depended on the old behaviour changed silently.

## 30. First end-to-end attempt, and a bug it caught

Every component was run against real data after the pricing and ranking
changes.

| Component | Result |
|---|---|
| Test suite | 164 passed |
| Optimiser | converged in 2 sweeps, FEASIBLE |
| Schedule | 404 centres, 8,080 consignments |
| Storage gap | 7 centres identified |
| Risk alert | 3,258 consignments flagged for a week-9 closure |
| Replanning | 13,684 MT landed, +29.8% improvement |
| Historical backtest | chosen plan 48% below the official-calendar baseline |

**The run caught a real bug.** The optimiser kept converging after one sweep
on safety 1.5 - its own starting point - and refusing to move. The cause was
`--winters 160` capping the *load*, so the CLI sized the safety floor from
160 scenarios rather than all 10,000. The longest closure in that slice is
106 days against 125 in the full set, which puts the floor a whole multiplier
step too low, and every candidate below it then breached so badly that the
wasteful starting plan looked best by comparison.

That is exactly the sampling trap of finding 27, fixed inside the engine and
reintroduced at the CLI boundary. `_load` now returns the full scenario set
alongside the searched slice, and the floor is always derived from the
former.

**After the fix:**

```
sized against all 10,000 scenarios (longest closure 125 days)
safety floor 1.389
  sweep 1: safety_multiplier -> 1.389   cvar 92,062,906
  sweep 1: front_load        -> 0.3     cvar 88,180,804
  converged after 2 sweeps
  safety multiplier 1.389, FEASIBLE
```

CVaR 88,180,804 on the search set and 88,213,450 on winters it never saw -
0.04% apart, so it generalises cleanly. It lands on the derived floor exactly.

**A misleading message helped hide it.** The progress line printed the search
set's longest closure next to a floor computed from a different set, so it
read "106-day worst closure: safety 1.389" - two figures that cannot both be
right. It now reports only what it actually used.

**Known limitation, not a bug.** Coordinate descent reaches severity 0.01246
where an exhaustive check finds 0.01006 - 2,895 people against 2,338, both
being the storage-limited residual from finding 23. It lands near the
optimum rather than on it, which is what the method gives.

## 31. Proper end-to-end run, and the worst bug yet

Finding 30 was not a real end-to-end test: the components were exercised
before the last two fixes, and the backtest read an output file that was then
deleted. Redone from a clean extract of the delivered zip, running each stage
into the next.

| Stage | Result |
|---|---|
| Test suite | 164 passed |
| Optimiser, real data, writing into the repo | 0 errors, converged in 3 sweeps |
| Backtest, reading the optimiser's output | 54.6% below the official-calendar baseline |
| Schedule | 404 centres, 7,218 consignments |
| Storage gap | 7 centres |
| Risk alert | 2,396 consignments for a week-9 closure |
| Replanning | 31,214 MT landed, +29.8% |

**The chain holds. The verdict it printed did not.**

The first clean run recommended a plan at safety 1.2 - below the 1.389 floor
it had just derived - and declared it **FEASIBLE**. Checked directly, that
plan breaches on its own search set (3,753 people short) and leaves all
232,398 short against a wider 1,500 scenarios.

**The policy had never reached the command line.** `choose_plan.py` declared
its argparse defaults as literals - 14 days, 7 days, 10% - written before the
no-shortage decision. They silently overrode the zero floors in
`FeasibilityRules`, so every CLI run since had been judged against rules
nobody had chosen, and reported success against them. The saved JSON proved
it: `{"max_food_shortage_days": 14.0, ...}` sitting under a policy of zero.

This is the most dangerous class of defect the project has produced - not a
wrong number but a false assurance, a tool telling a department a plan is
safe when it is not. Nothing in 164 tests caught it, because every test
constructs `FeasibilityRules` directly and never goes through argparse.

**The fix** is that the CLI reads its defaults from `FeasibilityRules()`
rather than restating them, so the policy lives in exactly one place. The
floors in force are now printed on every run:

```
service floors: food 0d, medicine 0d, people 0%, judged at p100
```

**Re-run, it now says the true thing:**

```
NO FEASIBLE PLAN FOUND. This is the closest the search got;
it still breaks the following floors:
  - 1% of people are left short (limit 0%)
```

That 1% is the seven Changthang sheds of finding 23. Zero shortage in every
sampled winter is unreachable until they are enlarged, and the tool now says
so plainly instead of claiming otherwise.

**A second, milder problem the run exposed.** The recommended plan moves
between runs: 120 winters gave safety 1.2 with heavy front-loading, 160 gave
1.389 with light. Feasibility is judged on whichever winters the run happened
to load, so a plan sized below the global floor can still pass locally. The
floor is now derived from all 10,000 scenarios, but the breach check is not,
and it should be.

## 32. The verdict moved off the search set, and the sample learned to include bad winters

Two fixes, one following from the other.

**The verdict is now checked against 2,000 scenarios, not the 84 searched.**
A plan sized below the global floor could clear the floors on a slice that
happened to lack the long closures, and be reported feasible when it was not.
The CLI now re-evaluates the chosen plan on a wide verification set and takes
the verdict from that, saying so on every run. Where the two disagree it says
that too, rather than quietly preferring the flattering one.

**That immediately exposed a worse problem.** With the verdict honest, the
chosen plan turned out to leave **100% of people short** in one scenario of
2,000: a closure starting 10.7 weeks into a 16-week dispatch season and
lasting 96 days. Dispatch is cut at 62% of the plan while the closure needs
more than that, so every centre runs dry.

It is a genuine vulnerability, not a modelling artefact, and heavy
front-loading fixes it. The search never found that out, because an 84-winter
random slice does not contain a one-in-two-thousand combination. The search
was optimising against a comfortable picture.

**So the sample now includes the winters worth planning against.**
`stratified_sample` reserves a fifth of the search set for the longest
closures and another fifth for the earliest starts - the two ways a winter
breaks a plan - and fills the rest at random. The tail is over-represented
deliberately: the search is choosing a plan to survive bad winters, not
estimating how common they are.

**The effect is large.**

| | Worst case across 2,000 scenarios |
|---|---|
| Random sample | 100% of people short (232,398) |
| **Stratified sample** | **4% of people short (~9,300)** |

The plan it now chooses sends **100% of the season's tonnage in the first 8
weeks** at safety 1.458 - far more cautious than anything the random sample
produced, because it has finally seen a winter that punishes delay.

Zero shortage remains out of reach, as findings 22 and 23 said it would: the
residual is the seven Changthang sheds plus the rare early-and-long closure.
The tool reports that plainly rather than claiming otherwise.

**What this says about the method.** Three times now the same mistake has
appeared in a different place: a figure computed from a convenient subset and
trusted as if it described the whole. The safety floor (finding 27), the CLI
load cap (finding 30), and now the search sample itself. Anything derived
from a slice needs checking against the full set before it is believed.

## 33. The output is now a shortlist, not a single answer

`choose_plan.py` reports the **top three plans** rather than only the winner,
each re-judged on the 2,000-scenario verification set and each with its own
dispatch schedule, so whichever is picked is ready to act on.

The search already scores dozens of candidates - 74 on the last real run -
and throwing away the runners-up discarded information the person signing
off actually wants.

**It says what varies, rather than leaving three rows to diff by eye:**

```
  #    safety   front  access              load order   surplus MT  worst centre
  1     1.458    28.0    0.00  rice atta kero medi fodd       26,899       0 days
  2     1.458    28.0    0.00  rice atta medi kero fodd       26,899       0 days
  3     1.458    28.0    0.00  rice medi atta kero fodd       26,899       0 days

  They differ in: load order.
  Their outcomes are within 1% of each other, so the choice is
  insensitive - any of them does about equally well.
```

**A flat shortlist is a finding, not a failure.** Three plans within 1% of
each other say several ways of stocking do about equally well and the
decision is not worth agonising over. A wide spread would say the opposite.
Here they differ only in load order and score identically, which means the
ordering is not binding - nothing is scarce enough for it to matter, the
same conclusion findings 15 and 17 reached from other directions.

**An earlier attempt was wrong and was discarded.** The first version offered
three *policy profiles* - cautious, balanced and lean - sized for closures of
125, 102 and 79 days. That answered a question nobody had asked: it imposed
three sizing policies rather than reporting what the search found. The
profiles produced a genuine spread (25,258 against 12,267 MT of surplus) but
it was manufactured by the tool's own assumptions, not discovered. A shortlist
should rank what the search actually scored.

**The real-data answer.** All three carry safety 1.458 with everything
dispatched in the first eight weeks, and in the worst of 2,000 winters no
centre goes a single day short of food or medicine. The remaining breach is
4% of people short - the seven Changthang sheds of finding 23, which no plan
reaches.

## What is new here

- `engine/risk.py` - CVaR and tail ratio, with invariant tests
- `engine/load.py` - bridges A's curated tables to the dataclasses, ready for
  integration; its tests skip cleanly until A's branch is merged
- `scripts/evaluate_plans.py` - plan comparison on mean and CVaR, runs on
  fixtures standalone or on curated data when present
- `tests/test_outcomes.py`, `tests/test_risk.py`, `tests/test_load.py`

72 tests pass, 6 skip pending integration.
