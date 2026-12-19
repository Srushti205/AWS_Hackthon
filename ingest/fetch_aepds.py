"""Placeholder for AEPDS entitlement data.

Entitlement-derived demand is used only when fallback mode is explicitly enabled.
"""
import argparse


def fetch_aepds(*, fallback_to_entitlements: bool = False) -> list[dict]:
    if not fallback_to_entitlements:
        raise NotImplementedError(
            "AEPDS source is not configured; entitlement fallback is disabled"
        )

    # TODO: Derive demand from validated entitlement records rather than estimates.
    raise NotImplementedError(
        "Entitlement-derived fallback is enabled but source mapping is not implemented"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch AEPDS data")
    parser.add_argument(
        "--fallback-to-entitlements",
        action="store_true",
        help="Allow entitlement-derived demand fallback",
    )
    args = parser.parse_args()

    try:
        fetch_aepds(fallback_to_entitlements=args.fallback_to_entitlements)
    except NotImplementedError as exc:
        print(exc)


if __name__ == "__main__":
    main()
