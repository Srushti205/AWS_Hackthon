"""Scaffold for parsing the Ladakh High Reaches PDF.

No PDF has been supplied. This script intentionally creates no fabricated rows.
"""
from pathlib import Path
import argparse

import pdfplumber


def parse_pdf(pdf_path: Path) -> list[dict]:
    if not pdf_path.exists():
        raise FileNotFoundError(pdf_path)

    rows: list[dict] = []
    with pdfplumber.open(pdf_path) as pdf:
        for page_number, page in enumerate(pdf.pages, start=1):
            text = page.extract_text() or ""
            # TODO: Add source-table parsing and validation once the PDF is supplied.
            print(f"Read page {page_number}: {len(text)} characters")
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description="Parse Ladakh High Reaches PDF")
    parser.add_argument("pdf", type=Path, help="Path to the source PDF")
    args = parser.parse_args()
    rows = parse_pdf(args.pdf)
    print(f"Parsed {len(rows)} validated source rows")


if __name__ == "__main__":
    main()
