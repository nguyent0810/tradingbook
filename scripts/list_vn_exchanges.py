#!/usr/bin/env python3
"""
Emit JSON array of {symbol, exchange, type} for scripts/backfill-symbol-exchange.ts.

Uses vnstock Listing(source="VCI").symbols_by_exchange(). Requires network.
On failure exits with code 2.

Usage:
  python scripts/list_vn_exchanges.py --output data/vn-exchanges.tmp.json
"""
from __future__ import annotations

import argparse
import json
import sys

try:
    from vnstock import Listing
except ImportError:
    print("Install dependencies: pip install -r requirements.txt", file=sys.stderr)
    sys.exit(2)


def main() -> None:
    parser = argparse.ArgumentParser(description="Export VN symbol -> exchange to JSON")
    parser.add_argument("--output", type=str, required=True, help="File to write (UTF-8 JSON)")
    args = parser.parse_args()

    df = Listing(source="VCI").symbols_by_exchange()
    if df is None or df.empty:
        raise RuntimeError("VCI: empty listing")
    cols = {c.lower(): c for c in df.columns}
    for needed in ("symbol", "exchange", "type"):
        if needed not in cols:
            raise RuntimeError(f"No {needed} column in {list(df.columns)}")

    out = [
        {
            "symbol": str(row[cols["symbol"]]).strip().upper(),
            "exchange": str(row[cols["exchange"]]).strip().upper(),
            "type": str(row[cols["type"]]).strip().upper(),
        }
        for _, row in df.iterrows()
    ]
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
        f.write("\n")
    print(f"[list_vn_exchanges] wrote {len(out)} rows to {args.output}", file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        print(str(e), file=sys.stderr)
        sys.exit(2)
