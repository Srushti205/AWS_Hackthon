# SANCHAY
### Intelligent Winter Supply Planning & Resilience Platform for Ladakh

<p align="center">
  <strong>Plan Ahead. Allocate Smarter. Stay Prepared.</strong>
</p>

<p align="center">
  A data-driven decision-support platform designed to strengthen essential supply preparedness across remote Himalayan regions during prolonged winter isolation.
</p>

---

## 🎥 Project Demo

[![Watch Sanchay Demo](https://img.youtube.com/vi/qvjpcq3poZ8/maxresdefault.jpg)](https://youtu.be/qvjpcq3poZ8)

**[▶ Watch the Sanchay Demo on YouTube](https://youtu.be/qvjpcq3poZ8)**

---

## 1. Overview

Every winter, remote regions of Ladakh face prolonged isolation due to heavy snowfall, road closures, extreme weather conditions, and unpredictable transportation availability.

Government departments undertake advance stocking and distribution of essential commodities. However, determining exactly how much each distribution centre needs requires accounting for several interconnected factors:

- Expected demand and consumption patterns.
- Existing inventory and available supplies.
- Storage capacity at individual centres.
- Duration of anticipated winter isolation.
- Transportation and accessibility constraints.
- Availability of essential commodities and medicines.

**Sanchay** addresses this planning challenge through an integrated winter supply planning and decision-support system.

It brings demand estimation, inventory assessment, constrained supply allocation, shortage-risk prediction, and scenario-based simulations into one platform.

Rather than simply displaying existing stock levels, Sanchay helps officials understand what each centre needs, where shortages may occur, and how limited supplies should be distributed before winter disruptions intensify.

---

## 2. The Problem

Traditional supply preparedness involves multiple departments, distribution centres, inventory records, and transportation considerations.

While advance stocking and departmental preparedness are already undertaken, important planning challenges remain:

1. **Fragmented information:** Centre-wise demand, inventory, storage, and supply availability must be considered together.
2. **Uncertain demand:** Consumption requirements vary across locations and isolation periods.
3. **Limited resources:** Available supplies must be distributed across centres with competing requirements.
4. **Geographical constraints:** Road closures and transportation disruptions affect accessibility.
5. **Delayed shortage identification:** Identifying future shortages before they become critical is difficult.
6. **Limited scenario planning:** Officials need to understand how changing winter conditions or reduced supply availability could affect preparedness.

The challenge is not simply stocking supplies. It is determining the right quantity, at the right location, before accessibility is disrupted.

---

## 3. Our Solution

Sanchay provides a unified planning environment that converts centre-level supply information into actionable stocking and allocation recommendations.

The platform enables administrators to:

- Estimate centre-specific supply requirements.
- Evaluate existing inventory against projected demand.
- Generate allocation recommendations under resource and storage constraints.
- Identify centres at risk of shortages.
- Simulate different winter disruption scenarios.
- Compare existing stocking plans against optimized recommendations.
- Understand the reasoning behind allocation decisions.

The objective is to move from reactive shortage management to proactive, evidence-based winter preparedness.

---

## 4. Key Features

### 4.1 Winter Readiness Dashboard
A centralized overview of supply preparedness across monitored regions.

- Overall winter readiness indicators.
- Inventory and supply availability.
- Centre-wise shortage risk.
- High-priority locations requiring attention.
- Summary of recommended allocations.

### 4.2 Geographical Supply Monitoring
A map-based view of distribution centres across Leh and Kargil.

- Visualize centre locations.
- Understand geographical distribution.
- Identify vulnerable and high-risk centres.
- View location-specific stocking and shortage information.

### 4.3 Demand Estimation
Estimate the quantity of essential supplies required at individual centres.

The planning process considers expected consumption, existing stock, planning and isolation duration, centre-specific requirements, and available storage capacity.

### 4.4 Intelligent Supply Allocation
Generate supply distribution recommendations while considering operational constraints.

The allocation process considers available supply quantities, projected centre-wise demand, existing inventory, storage limitations, and relative shortage risk and priority.

### 4.5 Winter Disruption Simulations
Evaluate how different scenarios could affect supply preparedness, including extended winter isolation, reduced incoming supply, changes in centre accessibility, increased demand, and transportation disruptions.

Simulation results help officials understand potential shortages and evaluate alternative stocking strategies.

### 4.6 Shortage Risk Analysis
Identify locations where available inventory may become insufficient.

- Highlight vulnerable centres.
- Estimate potential shortage periods.
- Identify critical supply gaps.
- Support priority-based intervention.

### 4.7 Explainable Recommendations
Sanchay aims to make allocation recommendations understandable rather than treating them as unexplained outputs.

Officials can examine why a centre receives a particular allocation, how existing inventory affects its requirement, which constraints influence the recommendation, and how alternative scenarios change the outcome.

### 4.8 Plan Comparison and Reporting
Compare baseline stocking decisions with recommended plans to understand improvements in preparedness.

---

## 5. How Sanchay Works

```mermaid
flowchart TD
    A[Supply & Centre Data] --> B[Data Processing]
    B --> C[Demand Estimation]
    C --> D[Inventory Assessment]
    D --> E[Constrained Supply Allocation]
    E --> F[Shortage Risk Analysis]
    F --> G[Winter Scenario Simulation]
    G --> H[Plan Comparison]
    H --> I[Actionable Recommendations]
    I --> J[Government Decision Support]
```

1. **Data Collection:** Collect centre-level demand, available inventory, storage capacity, supply availability, and accessibility information.
2. **Demand Estimation:** Calculate projected requirements for each distribution centre over the planning period.
3. **Inventory Assessment:** Evaluate existing stock against estimated requirements to identify supply gaps.
4. **Supply Allocation:** Generate recommended allocations while respecting available resources and centre-level constraints.
5. **Risk Analysis:** Identify centres that may experience shortages and determine their relative priority.
6. **Scenario Simulation:** Test alternative conditions to understand the impact of extended isolation, reduced supplies, or accessibility changes.
7. **Decision Support:** Present recommended stocking plans, comparisons, risk indicators, and explanations through the dashboard.

---

## 6. Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React.js, Vite |
| Backend API | Node.js |
| Simulation Engine | Python |
| Cloud Infrastructure | Amazon Web Services |
| Frontend Hosting | Nginx on Amazon EC2 |
| API and Compute | Node.js and Python services on Amazon EC2 |
| Source Control | Git and GitHub |

---

## 7. AWS Cloud Architecture

Sanchay runs on an existing Amazon EC2 instance. Nginx serves the production frontend and routes API traffic to the Node.js backend, which invokes the Python simulation engine.

| AWS / Platform Component | Purpose |
|---|---|
| Amazon EC2 | Hosts the application services and production deployment. |
| Nginx | Serves the built frontend and proxies API requests. |
| Node.js | Provides application API endpoints. |
| Python | Runs the supply planning and simulation engine. |

The frontend, application API, and simulation engine work together on the existing instance to support planning, scenario evaluation, and reporting.

---

## 8. Expected Impact

Sanchay aims to strengthen winter supply preparedness through:

- **Better resource utilization:** Distribute limited supplies based on actual centre-level requirements.
- **Reduced shortage risks:** Identify potential supply gaps before they become critical.
- **Improved preparedness:** Evaluate alternative winter conditions before transportation disruptions occur.
- **Transparent decisions:** Provide understandable reasons behind allocation recommendations.
- **Faster planning:** Bring multiple planning considerations into a unified interface.
- **Scalable operations:** Extend the planning framework to additional centres, districts, and essential supply categories.

---

## 9. Scalability & Future Scope

Sanchay is designed with the potential to extend beyond its initial Ladakh use case.

Future enhancements include multi-district expansion, real-time integration with inventory and supply records, weather intelligence, transportation optimization, historical validation, advanced demand forecasting, multi-commodity planning, and role-based access for administrators and distribution-centre operators.

---

## 10. Getting Started

### Prerequisites

- Node.js and npm
- Python 3.x
- Git

### Clone the Repository

```bash
git clone https://github.com/Srushti205/AWS_Hackthon.git
cd AWS_Hackthon
```

### Install Dependencies

Install frontend dependencies:

```bash
cd client
npm install
```

Install backend dependencies from the repository's Node.js project configuration and Python dependencies from `requirements.txt`:

```bash
cd ../server
npm install
cd ..
pip install -r requirements.txt
```

### Environment Configuration

Create the required `.env` files based on the environment variables used by the application. Do not commit credentials, API keys, or AWS access keys to the repository.

### Run the Application

Start the frontend and backend using the development scripts configured in their respective `package.json` files. Run the Python simulation engine using its configured entry point.

---

## 11. Project Structure

```text
AWS_Hackthon/
├── client/       # React and Vite frontend
├── server/       # Node.js API and application services
├── engine/       # Python planning and simulation logic
├── data/         # Curated application datasets
├── contracts/    # Shared API and data contracts
├── model/        # Data models and domain definitions
├── tests/        # Project tests
├── requirements.txt
└── README.md
```

---

## 12. Intended Users

Sanchay is designed as a decision-support platform for government supply and distribution planners, district and departmental administrators, inventory and warehouse management authorities, essential commodity distribution coordinators, and regional disaster preparedness and resilience teams.

The platform supports government officials in evaluating supply requirements and planning interventions. Final operational decisions remain with the relevant authorities.

---

## 13. Important Considerations

Sanchay is a planning and decision-support solution. Its recommendations depend on the quality of available inventory, demand, storage, transportation, and planning data.

Predicted shortages and simulated scenarios should be interpreted as planning estimates rather than guaranteed outcomes.

The platform is intended to complement existing government stocking, procurement, and distribution mechanisms rather than replace them.

---

## 14. Acknowledgements

Built with the vision of improving essential supply preparedness and strengthening resilience in geographically isolated regions.

**Sanchay — Because preparedness should begin before the roads close.**

---

## 15. License

This project is currently developed as a hackathon project.
