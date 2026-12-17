"""Upload raw and curated handoff data to S3."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT / "data" / "raw"
CURATED_DIR = ROOT / "data" / "curated"
REPORT_PATH = ROOT / "model" / "validation_report.json"


def planned_uploads() -> tuple[list[tuple[Path, str]], list[str]]:
    uploads = []
    warnings = []

    for path in sorted(RAW_DIR.rglob("*")):
        if path.is_file() and path.name != ".gitkeep":
            key = "raw/" + path.relative_to(RAW_DIR).as_posix()
            uploads.append((path, key))

    required = [
        (CURATED_DIR / "winters.parquet", "curated/winters.parquet"),
        (CURATED_DIR / "closures.csv", "curated/closures.csv"),
        (REPORT_PATH, "curated/validation_report.json"),
    ]
    for path, key in required:
        if not path.is_file():
            raise FileNotFoundError(f"Required upload source is missing: {path}")
        uploads.append((path, key))

    centres_path = CURATED_DIR / "centres.parquet"
    if centres_path.is_file():
        uploads.append((centres_path, "curated/centres.parquet"))
    else:
        warnings.append(
            f"Skipping optional centre dataset; not found: {centres_path}"
        )
    return uploads, warnings


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync project data to S3.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Show planned uploads without contacting AWS.",
    )
    args = parser.parse_args()

    bucket = os.environ.get("WSR_S3_BUCKET", "").strip()
    if not bucket:
        parser.error("WSR_S3_BUCKET must be set")
    region = os.environ.get("AWS_REGION", "ap-south-1").strip() or "ap-south-1"
    uploads, warnings = planned_uploads()
    for warning in warnings:
        print(f"WARNING: {warning}", file=sys.stderr)

    if args.dry_run:
        print(f"Dry run for s3://{bucket}/ (region {region}):")
        for path, key in uploads:
            print(f"  {path.relative_to(ROOT)} -> s3://{bucket}/{key}")
        return

    import boto3

    client = boto3.client("s3", region_name=region)
    for path, key in uploads:
        client.upload_file(str(path), bucket, key)
        print(f"Uploaded {path.relative_to(ROOT)} -> s3://{bucket}/{key}")


if __name__ == "__main__":
    main()
