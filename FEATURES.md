# Sanchay — Screen-Wise Feature Documentation

**Sanchay** is a winter supply planning and resilience decision-support platform for **UT Ladakh** (Leh and Kargil districts), operating on a deterministic Python optimization engine (`engine/`), a Node.js/Express bridge (`server/`), and a React/Vite frontend (`client/`).

It plans pre-closure stocking across **404 curated ration shops**, simulates winter pass closures, compares candidate stocking strategies, explains village-level allocations and storage bottlenecks, handles mid-season emergency replanning, and supports multilingual access.

---

## Global Architecture & Shared Features

### Application Shell (`client/src/components/Shell.jsx`)
- **Left Navigation Sidebar:**
  - Deep forest green background using the custom mountain artwork (`client/public/sidebar-bg.jpg`).
  - Bold **Sanchay** brand mark and circular logo.
  - Collapsible desktop sidebar and responsive mobile slide-over drawer.
  - Three grouped sections:
    - **WORKSPACE:** Overview, Stocking Plans, Compare Plans, Village Allocation, Dispatch Schedule
    - **OPERATIONS:** Mid-season Replanning, Storage Analysis, Historical Validation
    - **SYSTEM:** Data & Assumptions, Reports
- **Compact Top Header:**
  - Global **Winter Season / Scenario selector** (`2026–27 · Scenario #<id>`) updating dashboard and downstream views dynamically.
  - Latest simulation timestamp (`Last sim`).
  - **Language switcher** with English names alongside native scripts:
    - `English`
    - `हिन्दी (Hindi)`
    - `اردو (Urdu)`
    - `བོད་ཡིག (Bhoti)`
    - `پُرگی (Purgi)`
  - **Notifications bell** showing active priority alerts.
  - **User profile menu** (`Supply Officer` / `District Supply Desk`) with quick link to Data & Assumptions.

### Multilingual Support (`client/src/i18n/index.js`, `client/src/i18n/pages.js`)
- Built with `i18next` and `react-i18next` (persisted in `localStorage` under `sanchay_lang`).
- Translates navigation, header controls, Overview KPIs, dynamic backend alert cards & action links, loading/error states, map filters & legends, and page headings across all 5 languages.
- Automatic fallback to English when a key is not present.

### Rule-Based Multilingual Chatbot — **The Winter Guardian** (`client/src/components/WinterGuardianChat.jsx`, `server/src/chatbot/`)
- Floating bottom-right launcher and expandable chat panel styled in the matching forest green (`#1E5649` / `#2C7262`) theme.
- Enlarged snow leopard mascot avatar (launcher, header, and message bubbles).
- **No LLM / no paid AI API / no external translation API** — powered by modular rule-based intelligence (`intentDetector`, `entityExtractor`, `synonymDictionary`, `conversationManager`, `knowledgeBase`, `dataRetriever`, `explanationEngine`, `responseGenerator`, `translationService`, `fallbackHandler`).
- Supports **English**, **Hindi (`हिन्दी (Hindi)`)**, and **Marathi (`मराठी (Marathi)`)**.
- Answers live data-grounded questions across Sanchay overview, demand estimation, allocation, dispatch/fleet capacity, storage constraints, shortages/risks, simulations, and dashboard metrics.
- Supports hypothetical **what-if** simulations without mutating the active plan.
- Displays a structured fallback message with clickable follow-up chips whenever information is unavailable or outside scope.

### Performance & Backend Caching (`server/engine_service.py`)
- Express server communicates with a persistent Python worker over stdio (`server/src/engineClient.js`).
- `STATE._cache` caches computed responses for `get_village_allocation`, `get_storage_analysis`, `get_historical_validation`, and `get_data_assumptions` keyed by active scenario, plan settings, centre count, assumptions, and `last_run_at`.

---

## Screen-by-Screen Feature Guide

### 1. Overview (`client/src/screens/OverviewScreen.jsx`)
**Purpose:** Rapid 10-second snapshot of winter supply readiness across all 404 Ladakh centres.
- **Compact Header:**
  - `Overview` title with live simulation timestamp badge.
  - Non-redundant status row showing:
    - `Active stocking plan` (e.g., `Even Spread`)
    - `Stocking horizon` (e.g., `16 weeks`)
    - `Simulated road closure duration` (e.g., `20 days`)
  - Primary CTA: **Create Stocking Plan**.
- **Four Top KPI Cards:**
  - `Villages assessed` (total centres + isolated weeks)
  - `Target supply (MT)` (with delivered MT and delivery rate `%`)
  - `Projected shortage` (centres short + summed commodity-shortage days)
  - `Storage gap (MT)` (with count of storage-constrained centres)
- **Interactive Ladakh Map (`client/src/components/CentreMap.jsx`):**
  - OpenStreetMap via React Leaflet (clean UI with attribution footer removed and no numbered cluster-zoom circles).
  - Risk-colored village markers (`No Shortage` green, `Constrained` amber, `Critical Risk` terracotta).
  - Filters for **Region** (`All`, `Leh`, `Kargil`), **Risk Level**, and **Commodity**.
  - Layer toggles for **Supply Hubs** (Leh & Kargil government, defence, and commercial supply locations) and **Access Route Corridors**, plus **Fit Ladakh** recenter action.
  - Clicking any village marker opens the contextual **Right Detail Drawer** with commodity-wise breakdown and constraint summary.
  - Clicking any supply hub pin shows a rich popup with category, town, role, and contact info.
- **Priority Alerts (Top 3):**
  - Dynamically generated from backend simulation results (shortage days, storage constraints, high-priority remote centres, stranded stock).
  - Translated across all 5 languages with severity badges and direct navigation links.
- **Quick Actions:** One-click links to Create stocking plan, Compare plans, View storage constraints, and Review historical performance.

---

### 2. Stocking Plans (`client/src/screens/StockingPlansScreen.jsx`)
**Purpose:** Configure the four deterministic engine settings and launch a winter resilience simulation.
- **Balanced Two-Column Layout (`xl:col-span-7` Left / `xl:col-span-5` Right):**
  - **Left Column:**
    - Plan name & active winter scenario display.
    - **1. Weekly Dispatch Distribution (16 Weeks from 1 Sep):**
      - Prominent **Total Allocation** banner showing live `%` and corresponding **MT**, validating `Total = 100%`.
      - Action buttons: **Reset to Equal Distribution** (`6.25%` per week) and **Distribute Remaining Share** (distributes remaining `%` across open weeks or scales proportionally).
      - Interactive **horizontal 16-week bar timeline** visually distinguishing **Configured** (`#1E5649`), **Needs attention** (`#B76D59`), and **Empty (0%)** (`#CBD5E1`) weeks.
      - **Compact Week Editor Panel** triggered by clicking any bar or week row: slider, numeric `%` input, `Clear (0%)`, date range, and live **MT** calculation.
      - **Four Expandable Phases** (`Phase 1: Weeks 0–3` through `Phase 4: Weeks 12–15`), each showing date range, cumulative `%`, cumulative `MT`, and an attention indicator.
  - **Right Column:**
    - **Live Configuration Summary** card with validation status, active weeks, load sequence, and **RUN WINTER SIMULATION** button.
    - **2. Safety Multiplier** slider (`0.5×–3.0×`) distinguishing engine default vs manual override.
    - **3. Access Priority** slider (`0–2` UI scale mapped to engine `[0, 1]`) balancing need vs remote villages.
    - **4. Commodity Load Order** drag-and-drop & arrow-reorderable vertical list (`Medicine`, `Rice`, `Atta`, `Kerosene`, `Fodder`).
- **Draft Persistence:** Saves/restores drafts in `localStorage` and resets cleanly to engine defaults.

---

### 3. Simulation Processing (`client/src/screens/SimulationProcessingScreen.jsx`)
**Purpose:** Live multi-stage execution view when submitting a stocking plan.
- Executes backend simulation & multi-plan optimization across the configured parameters.
- Shows structured pipeline stages from village requirement calculation through closure evaluation and unseen-scenario checks.
- Navigates directly to **Compare Plans / Simulation Results** on completion or back to **Stocking Plans** on error.

---

### 4. Simulation Results / Compare Plans (`client/src/screens/SimulationResultsScreen.jsx`)
**Purpose:** Compare candidate stocking plans and select the active plan.
- **Mandatory Policy Compliance Checks:** Explicit passed/failed indicators for:
  1. No village goes short of food
  2. No village goes without medicine
  3. Nobody is left short at all
- **Three Candidate Plan Cards:** Side-by-side comparison showing configuration, Average cost, **CVaR 10%** (mean cost of the worst 10% of winters), leftover stock, transport cost, policy compliance, and **Use This Plan** action.
- **Average Cost vs CVaR 10% Grouped Bar Chart:** Keeps average and tail-risk metrics visually separated.
- **Plan Sensitivity Summary:** Reports spread across the three plans and which settings vary.

---

### 5. Village Allocation (`client/src/screens/VillageAllocationScreen.jsx`)
**Purpose:** Explainable village-level allocation ledger over all 404 curated ration shops.
- **Backend API:** `GET /api/village-allocation` (`engine.schedule.build_stocking_schedule`, `explain_centre`).
- **Summary KPIs:** Keeps `Storable target`, `Allocated / delivered`, `Storage-limited demand`, and `Stranded consignments` strictly separated.
- **Filters & Pagination:** Filter by Region (`Leh`/`Kargil`), Commodity, Access type, Allocation status, and text search; sortable 20-row paginated table.
- **8-Section Village Detail Drawer (`RightDetailDrawer`):**
  1. Village Information (population, households, access class/weight, distance/walk hours)
  2. Target vs Allocated Quantity (unclamped vs storable target, delivered `%`, unsent/shortage days)
  3. Commodity-wise Allocation table (all 5 commodities)
  4. Why This Village Was Prioritised
  5. What Prevented Additional Allocation
  6. Storage Constraints
  7. Stranded Consignments
  8. Detailed Calculation & Weekly Grants (expandable section with priority score terms & week-by-week dispatches)

---

### 6. Dispatch Schedule (`client/src/screens/DispatchScheduleScreen.jsx`)
**Purpose:** Operational 16-week planned dispatch schedule and consignment manifest.
- **Backend APIs:** `GET /api/dispatch`, `GET /api/dispatch/export` (CSV).
- Explicitly marked as **Planned Schedule** (not completed field deliveries).
- **KPIs:** Total planned consignments, total planned tonnage (MT), dispatch period, and stranded tonnage (MT).
- **Interactive 16-Week Dispatch Timeline:** Visual weekly tonnage bars with closure cut-off markers.
- **Consignment Manifest Table:** Searchable, filterable (Week, Commodity, Depot, Arrival Status), 20-row paginated table showing Consignment ID, Dispatch Date, Village, Commodity, Tonnage (MT), Expected Arrival, and Status (`Planned (On time)` / `Stranded risk`).
- **CSV Export:** Downloads the full consignment schedule (`sanchay-dispatch-consignments.csv`).

---

### 7. Mid-season Replanning (`client/src/screens/MidSeasonReplanningScreen.jsx`)
**Purpose:** Emergency operations workflow for unexpected early winter pass closures.
- **Backend APIs:** `GET /api/replanning`, `POST /api/replanning/run` (`engine.replan.dispatches_at_risk`, `stock_on_hand`, `engine.simulate(start_week, initial_stock)`).
- **Section A — Current Conditions:** Select current stocking week (`0–15`), revised early closure date, expected closure duration, and optimization objective (`CVaR 10%`, `Mean cost`, `Worst shortage days`).
- **Section B — Actual Village Inventory:** Sample CSV download, CSV upload with header/value validation, and manual inline editing per village × commodity to override simulated baseline stock on hand.
- **Section C — At-Risk Consignments:** KPIs, **Affected Villages Leaflet Map**, and paginated queue sorted by days late behind the revised closure date.
- **Section D — Generate Revised Plan:** Prominent **REPLAN** CTA optimizing dispatches across remaining open weeks (`as_of_week..15`).
- **Section E — Before & After Comparison:** Shows at-risk consignment delta, recoverable tonnage, shortage days saved, CVaR 10% improvement `%`, plain-language schedule changes, villages still remaining at risk, and **Adopt Revised Plan**.

---

### 8. Storage Analysis (`client/src/screens/StorageAnalysisScreen.jsx`)
**Purpose:** Dedicated analysis of depot shed capacity bottlenecks and displaced commodities.
- **Backend API:** `GET /api/storage-analysis`.
- **KPIs:** Total storage capacity (MT), required storage (MT), live storage gap (MT), and affected village count.
- **Documented Project Finding Banner:** Separately reports the benchmark finding of **7 Changthang storerooms requiring ~60 MT** additional capacity without conflating it with dynamic dataset counts.
- **Horizontal Storage Utilization Chart:** Top 14 villages plotted against the `100%` shed capacity threshold.
- **Affected Storage Locations Map:** Leaflet map highlighting constrained vs unconstrained sheds.
- **Sortable Table:** Searchable, toggleable (`Show constrained only`), paginated table displaying available vs required capacity, additional space required (MT), and displaced commodities.

---

### 9. Historical Validation (`client/src/screens/HistoricalValidationScreen.jsx`)
**Purpose:** Deterministic backtest across all **8 reconstructed Ladakh winters (`2017–18` to `2024–25`)** from `data/curated/closures.csv`.
- **Backend API:** `GET /api/historical-validation`.
- **Calendar Baseline vs Proposed Plan KPIs:** Winters validated, policy pass rate, mean total cost, and worst-winter shortage days.
- **Explicit Failure Case Spotlight:** Prominently highlights **`2017–18` (117 days closed)** and **`2018–19` (164 days closed)**, explaining why severe multi-month closures broke zero-shortage policy checks.
- **Selectable 8-Winter Timeline:** Click any winter card to view exact closure/reopening dates, policy compliance pills, cost/shortage/leftover breakdown, historical record notes, and external source links.
- **Comparison Charts & Matrix:** Grouped bar charts for **Shortage Impact**, **Leftover Stock**, and **Total Cost**, plus a **Policy Compliance Matrix**.

---

### 10. Data & Assumptions (`client/src/screens/DataAssumptionsScreen.jsx`)
**Purpose:** Full transparency over model inputs, statutory rules, data provenance, and editable parameters.
- **Backend APIs:** `GET /api/data-assumptions`, `PUT /api/demand/assumptions`, `POST /api/centres/reset`, `GET /api/centres/export`.
- **Four Major Documented Assumptions:**
  1. Shed capacities are synthesised from village size
  2. Consumption follows entitlement rather than actual offtake
  3. Waste pricing is judgement-based (tiered carryover rates from `engine.cost`)
  4. Closure modelling uses eight reconstructed winters
- **Progressive Disclosure Sections:**
  - Legal entitlement rules (PHH, AAY, NPNH, kerosene, 84/16 rice/atta split) & editable fodder, medicine, and safety multiplier controls.
  - Expandable technical methodology covering curated sources (`centres.metadata.json`, `centres_provenance.csv`), synthesised attributes, transport/access weight formulas, and known discrepancies.
- **Centre Registry Table:** Searchable, filterable (District, Access class), 15-row paginated view of all 404 fair-price shops with monthly demand, target, storage capacity, and headroom badges.

---

### 11. Reports (`client/src/screens/ReportsScreen.jsx`)
**Purpose:** Exportable report centre grounded in live backend simulation data.
- **Backend APIs:** `GET /api/reports/summary`, `GET /api/reports/export/:reportType`.
- **Seven Report Types:**
  1. Winter Readiness Summary (`winter-readiness`)
  2. Plan Comparison (`plan-comparison`)
  3. Village Allocation (`village-allocation`)
  4. Dispatch Schedule (`dispatch-schedule`)
  5. Storage Analysis (`storage-analysis`)
  6. Historical Validation (`historical-validation`)
  7. Mid-season Replanning Report (`replanning`)
- **Selectors & Exports:** Choose Report Type and Winter Scenario, inspect live preview metrics/tables, download full **CSV** files directly, or use **Print / Save PDF** (`window.print()`).

---

## Backend API Summary (`server/src/index.js`)

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service & Python engine health check |
| `GET` / `POST` | `/api/dashboard`, `/api/dashboard/run` | Overview KPIs, centre rows, alerts |
| `GET` / `PUT` | `/api/demand`, `/api/demand/assumptions` | Entitlements, demand table & assumption updates |
| `PUT` / `POST` / `GET` | `/api/centres`, `/api/centres/import`, `/api/centres/export`, `/api/centres/reset` | Centre CRUD & CSV import/export |
| `GET` / `POST` | `/api/scenarios`, `/api/scenarios/reset` | Winter scenarios & active plan defaults |
| `POST` | `/api/simulate`, `/api/simulate/compare` | Deterministic simulation & plan comparison |
| `POST` | `/api/inventory/optimize`, `/api/inventory/select-plan` | Candidate search, Monte Carlo & active plan selection |
| `GET` / `POST` | `/api/dispatch`, `/api/dispatch/plan`, `/api/dispatch/confirm`, `/api/dispatch/export` | Planned dispatch schedule & consignment CSV |
| `GET` | `/api/village-allocation` | 404-village allocation & 8-section drawer explanations |
| `GET` | `/api/storage-analysis` | Shed utilization, storage gaps & Changthang finding |
| `GET` / `POST` | `/api/replanning`, `/api/replanning/run` | At-risk preview & mid-season emergency replan |
| `GET` | `/api/historical-validation` | 8-winter backtest (`2017–18` to `2024–25`) |
| `GET` | `/api/data-assumptions` | Provenance, 4 core assumptions & registry |
| `GET` | `/api/reports/summary`, `/api/reports/export/:reportType` | Preview & CSV export for all 7 reports |
| `GET` / `POST` | `/api/chat/config`, `/api/chat`, `/api/chat/reset` | The Winter Guardian multilingual rule-based chatbot |
