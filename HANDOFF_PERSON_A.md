# Person A Handoff

## Person B - Closure and Weather Analysis

- Load `data/curated/mock_winters.parquet` for 100 scenario fixtures (**mock**; use `data/curated/winters.parquet` for 10,000 generated model scenarios).
- Load `data/curated/zojila_weather.parquet` for real Open-Meteo observations; load `data/curated/closures.csv` for the closure template.
- Contract reference: `contracts/sampled_winter.schema.json` and `contracts/schemas.py`.
- Load winters: `pd.read_parquet("data/curated/winters.parquet")`
- Load weather: `pd.read_parquet("data/curated/zojila_weather.parquet")`

## Person C - Demand and Scenario Modeling

- Load `data/curated/winters.parquet` for model scenarios; load `data/curated/closures.csv` and `model/validation_report.json` for observed durations and validation.
- Contract reference: `contracts/sampled_winter.schema.json`.
- Load scenarios: `pd.read_parquet("data/curated/winters.parquet")`
- Load verdict: `json.load(open("model/validation_report.json"))["verdict"]`
- `winters.parquet` is model-generated; it is gated by the backtest verdict and is not an observed history.
- Fallback rule: if `validation_report.json` does not beat all three baselines (last winter repeats, 135-day mean, and Nov 30-Apr 15 calendar), use fixed scenario ranges of **30 / 70 / 130 days**.

## Person D - TypeScript/React Contracts

- Load `contracts/sampled_winter.schema.json` and `contracts/centre.schema.json` directly for generated types.
- Starter centres: `data/curated/starter_centres.parquet` plus CSV mirror (**12-row synthetic starter data only**); replace it with real `centres.parquet` when available.
- Contract reference: `contracts/schemas.py`.
- Load centres: `pd.read_parquet("data/curated/starter_centres.parquet")` or use `pandas.read_csv("data/curated/starter_centres.csv")` from Python; in JSON/TypeScript, use the two exported JSON schemas.
