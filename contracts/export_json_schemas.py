import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from contracts.schemas import Centre, SampledWinter

CONTRACTS_DIR = ROOT / "contracts"


def main() -> None:
    CONTRACTS_DIR.mkdir(parents=True, exist_ok=True)
    schemas = {
        "sampled_winter.schema.json": SampledWinter.model_json_schema(),
        "centre.schema.json": Centre.model_json_schema(),
    }
    for filename, schema in schemas.items():
        path = CONTRACTS_DIR / filename
        path.write_text(json.dumps(schema, indent=2), encoding="utf-8")
        print(f"Wrote {path}")


if __name__ == "__main__":
    main()
