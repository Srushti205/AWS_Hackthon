"""Extract High Reaches table rows without inventing missing source values."""
from pathlib import Path
import argparse
import re

import pdfplumber


FIELD_ALIASES = {
    "centre_name": {"centrename", "centername", "centre", "center", "name"},
    "district": {"district"},
    "circle": {"circle"},
    "altitude_m": {"altitudem", "altitudemeters", "altitude"},
    "distance_km": {"distancekm", "distance"},
    "souls": {"souls", "population"},
    "walk_hours": {"walkhours", "walkinghours"},
    "remarks": {"remarks", "remark"},
    "source_url": {"sourceurl", "url"},
}
REQUIRED_TABLE_FIELDS = {"centre_name", "district", "circle"}


def _header_field(value: object) -> str | None:
    normalized = re.sub(r"[^a-z0-9]", "", str(value).lower())
    for field, aliases in FIELD_ALIASES.items():
        if normalized in aliases:
            return field
    return None


def parse_pdf(pdf_path: Path) -> list[dict]:
    if not pdf_path.exists():
        raise FileNotFoundError(pdf_path)

    rows: list[dict] = []
    with pdfplumber.open(pdf_path) as pdf:
        for page_number, page in enumerate(pdf.pages, start=1):
            for table in page.extract_tables() or []:
                header_index = None
                field_names: list[str | None] = []
                for index, table_row in enumerate(table):
                    candidate_fields = [_header_field(cell) for cell in table_row]
                    if REQUIRED_TABLE_FIELDS <= set(candidate_fields):
                        header_index = index
                        field_names = candidate_fields
                        break
                if header_index is None:
                    continue
                for table_row in table[header_index + 1:]:
                    values = {}
                    for field, cell in zip(field_names, table_row):
                        if field is not None:
                            values[field] = str(cell).strip() if cell is not None else ""
                    if values.get("centre_name", "").strip():
                        values.setdefault("source_url", "")
                        rows.append(values)
            print(f"Read page {page_number}")
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description="Parse Ladakh High Reaches PDF")
    parser.add_argument("pdf", type=Path, help="Path to the source PDF")
    args = parser.parse_args()
    rows = parse_pdf(args.pdf)
    print(f"Extracted {len(rows)} table rows")


if __name__ == "__main__":
    main()
