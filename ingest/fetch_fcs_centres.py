"""Scaffold for Ladakh FCS&CA sale-centre data.

Known headline counts are retained as constants, but no centre rows are fabricated.
"""

KNOWN_COUNTS = {
    "sale_centres": 404,
    "nfsa_cards": 28926,
    "aay_cards": 5447,
    "phh_cards": 23479,
}


def fetch_centres(output_path=None) -> list[dict]:
    """Fetch and normalize real sale-centre records.

    TODO: Add the authoritative Ladakh FCS&CA source URL/API and schema mapping.
    """
    raise NotImplementedError(
        "Ladakh FCS&CA source is not configured; refusing to fabricate centre rows"
    )


def main() -> None:
    print("Known Ladakh FCS&CA totals:", KNOWN_COUNTS)
    try:
        fetch_centres()
    except NotImplementedError as exc:
        print(exc)


if __name__ == "__main__":
    main()
