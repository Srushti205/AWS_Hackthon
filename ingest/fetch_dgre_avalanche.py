"""Fetch DGRE avalanche warning bulletins for Kargil and Leh.

WHY THIS EXISTS
---------------
DGRE (Defence Geoinformatics Research Establishment, DRDO) publishes a daily
Avalanche Warning Bulletin as a PDF, with a danger level per district. It
covers the UT of Ladakh explicitly, giving Kargil and Leh their own level and
an altitude threshold above which that level applies.

Two things make this worth ingesting:

  1. It is an independent official corroboration of the closure record. On
     04-03-2025, inside the 2024-25 closure (27 Feb to 1 Apr), DGRE rated
     Kargil at level 4 - "highly unsafe", large avalanches likely from most
     paths - and Leh at level 2. The closure dates come from news reports;
     the hazard record is a second, independent witness to the same event.

  2. It is a daily per-district covariate. The closure model currently uses
     Zojila weather only. Avalanche danger is the mechanism that actually
     shuts the road, so it is a better predictor than snowfall alone - and it
     is published for Kargil and Leh separately, which snowfall at a single
     Zojila grid point is not.

DANGER SCALE (from the bulletin's own legend)
  1 Green  generally safe; isolated instability may exist
  2 Yellow partly unsafe; a few paths loaded with unstable snow
  3 Orange unsafe; some paths loaded with deep unstable snow
  4 Red    highly unsafe; large avalanches likely from most paths
  5 Black  extremely unsafe; large avalanches likely from all paths

NETWORK
-------
drdo.gov.in is not reachable from the analysis sandbox this was written in
(the proxy refuses it), so this script has not been run end to end here. It
is written to run in the project's AWS environment, which has egress. Run it
with --dry-run first to print the URLs it would fetch without any network.

URL LAYOUTS (both confirmed to exist)
  current season:
    .../sites/default/files/avalanche_warning_bulletin/DGRE_AWB_04-Mar-2025.pdf
  archived by month:
    .../sites/default/files/2025-03/DGRE_AWB_04-Mar-2025.pdf
  some older files drop the underscores:
    .../sites/default/files/avalanche_warning_bulletin/DGRE_AWB24Nov2025.pdf

Not every date exists; bulletins lapse outside the snow season and the
occasional day is missing. Misses are recorded, not raised.

A NOTE ON THE BULLETIN NUMBER
-----------------------------
Do not trust the "AWB No: 2023-24 124" season label - the 04-03-2025 bulletin
carries a 2023-24 label. Use the filename date as the authoritative date.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass, asdict
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT / "data" / "raw"
OUT_CSV = RAW_DIR / "dgre_avalanche.csv"
OUT_META = RAW_DIR / "dgre_avalanche.metadata.json"

BASE = "https://drdo.gov.in/drdo/sites/default/files"
DISTRICTS = ("Kargil", "Leh")

DANGER_MEANING = {
    1: "Green - generally safe, isolated instability may exist",
    2: "Yellow - partly unsafe, a few paths loaded with unstable snow",
    3: "Orange - unsafe, some paths loaded with deep unstable snow",
    4: "Red - highly unsafe, large avalanches likely from most paths",
    5: "Black - extremely unsafe, large avalanches likely from all paths",
}


@dataclass
class Reading:
    bulletin_date: str
    district: str
    danger_level: int
    altitude_threshold_m: int | None
    source_url: str


def candidate_urls(day: date) -> list[str]:
    """Every known filename layout for one date, most likely first."""
    stamp = day.strftime("%d-%b-%Y")          # 04-Mar-2025
    compact = day.strftime("%d%b%Y")          # 04Mar2025
    month_dir = day.strftime("%Y-%m")         # 2025-03
    return [
        f"{BASE}/avalanche_warning_bulletin/DGRE_AWB_{stamp}.pdf",
        f"{BASE}/{month_dir}/DGRE_AWB_{stamp}.pdf",
        f"{BASE}/avalanche_warning_bulletin/DGRE_AWB{compact}.pdf",
        f"{BASE}/{month_dir}/DGRE_AWB{compact}.pdf",
    ]


def parse_ladakh_section(text: str, day: date, url: str) -> list[Reading]:
    """Pull Kargil and Leh danger levels out of the bulletin text.

    The PDF flattens into two interleaved columns, so a district name is not
    reliably adjacent to its own number in reading order. Anchoring on the
    district name and taking the first bare 1-5 after it is what survives
    that: the altitude, when present, follows as a 3-4 digit number.
    """
    readings: list[Reading] = []
    for district in DISTRICTS:
        match = re.search(
            rf"{district}\s*[.:]?\s*([1-5])\b(?:\D{{0,40}}?(\d{{3,4}})\s*(?:Mtr|m\b))?",
            text,
            re.IGNORECASE,
        )
        if not match:
            continue
        altitude = int(match.group(2)) if match.group(2) else None
        readings.append(
            Reading(
                bulletin_date=day.isoformat(),
                district=district,
                danger_level=int(match.group(1)),
                altitude_threshold_m=altitude,
                source_url=url,
            )
        )
    return readings


def extract_text(payload: bytes) -> str:
    try:
        from pypdf import PdfReader
    except ImportError:  # pragma: no cover
        from PyPDF2 import PdfReader  # type: ignore
    import io

    reader = PdfReader(io.BytesIO(payload))
    return "\n".join(page.extract_text() or "" for page in reader.pages)


def fetch(url: str, timeout: int = 30) -> bytes | None:
    import urllib.error
    import urllib.request

    request = urllib.request.Request(url, headers={"User-Agent": "wsr-ingest/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            if response.status != 200:
                return None
            return response.read()
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError):
        return None


def daterange(start: date, end: date):
    day = start
    while day <= end:
        yield day
        day += timedelta(days=1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--start", required=True, help="first bulletin date, YYYY-MM-DD")
    parser.add_argument("--end", required=True, help="last bulletin date, YYYY-MM-DD")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="print the URLs that would be fetched and exit, touching no network",
    )
    args = parser.parse_args()

    start = date.fromisoformat(args.start)
    end = date.fromisoformat(args.end)
    if start > end:
        parser.error("--start must not be after --end")
    days = list(daterange(start, end))

    if args.dry_run:
        print(f"{len(days)} dates, first candidate URL for each:")
        for day in days[:5]:
            print(f"  {day}  {candidate_urls(day)[0]}")
        if len(days) > 5:
            print(f"  ... and {len(days) - 5} more")
        print(f"\nEach date falls back through {len(candidate_urls(start))} layouts.")
        return

    readings: list[Reading] = []
    missing: list[str] = []
    for day in days:
        for url in candidate_urls(day):
            payload = fetch(url)
            if payload is None:
                continue
            try:
                found = parse_ladakh_section(extract_text(payload), day, url)
            except Exception as exc:  # a malformed PDF should not stop the run
                print(f"WARNING: {url} did not parse: {exc}", file=sys.stderr)
                continue
            if found:
                readings.extend(found)
                break
        else:
            missing.append(day.isoformat())

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    import csv

    with OUT_CSV.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "bulletin_date",
                "district",
                "danger_level",
                "altitude_threshold_m",
                "source_url",
            ],
        )
        writer.writeheader()
        for reading in readings:
            writer.writerow(asdict(reading))

    OUT_META.write_text(
        json.dumps(
            {
                "requested_range": [start.isoformat(), end.isoformat()],
                "dates_requested": len(days),
                "dates_with_a_bulletin": len(days) - len(missing),
                "dates_missing": missing,
                "readings": len(readings),
                "districts": list(DISTRICTS),
                "danger_scale": DANGER_MEANING,
                "caveat": (
                    "Bulletins lapse outside the snow season, so missing dates are "
                    "expected and are not errors. The AWB season label in the PDF is "
                    "unreliable; the filename date is authoritative."
                ),
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {len(readings)} readings for {len(days) - len(missing)} dates to {OUT_CSV}")
    if missing:
        print(f"No bulletin found for {len(missing)} dates (expected off-season)")


if __name__ == "__main__":
    main()
