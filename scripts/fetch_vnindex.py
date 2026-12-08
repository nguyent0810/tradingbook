#!/usr/bin/env python3
"""
Fetch VNINDEX daily OHLCV from free chart feeds (scripts/vn_free_bars.py) and
write normalized JSON for import-bars.ts.

Usage:
  python scripts/fetch_vnindex.py
  python scripts/fetch_vnindex.py --output data/vnindex.json

Requires: pip install -r requirements.txt
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from vn_free_bars import fetch_daily_bars  # noqa: E402


def date_to_utc_midnight_ms(dt: datetime) -> int:
    """Trading calendar day as UTC midnight epoch ms (stable dedupe key)."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    day = datetime(dt.year, dt.month, dt.day, tzinfo=timezone.utc)
    return int(day.timestamp() * 1000)


def fetch_vnindex_bars(
    min_rows: int = 100,
    start: str | None = None,
    end: str | None = None,
) -> list[dict]:
    """
    >= min_rows trading days.

    Default window stays 420 calendar days so the daily job is unchanged. Pass
    explicit `start`/`end` for a multi-year backfill — an explicit range is
    required there rather than a relative one, so the same command re-run on a
    different day requests exactly the same history.
    """
    if end:
        end_date = datetime.strptime(end, "%Y-%m-%d").date()
    else:
        # Inclusive end: add one calendar day so same-day / boundary fetches
        # are less likely to drop the latest session vs a strict "today" end.
        end_date = (datetime.now(timezone.utc) + timedelta(days=1)).date()
    start_date = (
        datetime.strptime(start, "%Y-%m-%d").date()
        if start
        else end_date - timedelta(days=420)
    )
    if start_date >= end_date:
        raise SystemExit(f"--start {start_date} must be before --end {end_date}")
    out = fetch_daily_bars("VNINDEX", start_date, end_date)
    if not out:
        raise RuntimeError("No VNINDEX rows from any feed")

    if len(out) < min_rows:
        print(
            f"Warning: only {len(out)} rows (wanted >= {min_rows}). "
            "Upstream may be rate-limited or range too short.",
            file=sys.stderr,
        )

    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch VNINDEX daily bars (free chart feeds)")
    parser.add_argument(
        "--output",
        "-o",
        default="data/vnindex.json",
        help="Output JSON path (array of OHLCV bars)",
    )
    parser.add_argument(
        "--min-rows",
        type=int,
        default=100,
        help="Warn if fewer trading rows than this",
    )
    parser.add_argument(
        "--start",
        default="",
        help="Explicit history start YYYY-MM-DD (backfill). Default: end - 420 days.",
    )
    parser.add_argument(
        "--end",
        default="",
        help="Explicit history end YYYY-MM-DD. Default: UTC today + 1 day.",
    )
    parser.add_argument(
        "--print-json",
        action="store_true",
        help="Also print full JSON to stdout (default: write file only + stderr summary)",
    )
    args = parser.parse_args()

    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    bars = fetch_vnindex_bars(
        min_rows=args.min_rows,
        start=args.start.strip() or None,
        end=args.end.strip() or None,
    )
    text = json.dumps(bars, indent=2)
    out_path.write_text(text, encoding="utf-8")

    print(f"Wrote {len(bars)} bars to {out_path.resolve()}", file=sys.stderr)
    if args.print_json:
        print(text)


if __name__ == "__main__":
    main()
