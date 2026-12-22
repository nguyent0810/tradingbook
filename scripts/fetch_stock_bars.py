#!/usr/bin/env python3
"""
Fetch daily OHLCV for active Vietnam stocks from free chart feeds
(scripts/vn_free_bars.py: VNDirect, then DNSE), write grouped JSON.

Reads symbol list from (in order):
  --symbols-file PATH
  else data/active-symbol-keys.json (from seed-stock-symbols.ts)
  else data/vn-symbols-seed.json (fallback)

Output default: data/stock-bars.json (override with --output).

Usage:
  python scripts/fetch_stock_bars.py
  python scripts/fetch_stock_bars.py --output data/stock-bars.json --calendar-days 200

Requires: pip install -r requirements.txt
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

# Windows: provider error text may contain Unicode; avoid cp1252 encode errors during fetch.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8")
        except Exception:
            pass

sys.path.insert(0, str(Path(__file__).resolve().parent))
from vn_free_bars import fetch_daily_bars  # noqa: E402


def _safe_exc_text(err: BaseException) -> str:
    return str(err).encode("ascii", errors="backslashreplace").decode("ascii")


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = ROOT / "data" / "stock-bars.json"
ACTIVE_KEYS = ROOT / "data" / "active-symbol-keys.json"
STATIC_SYMBOLS = ROOT / "data" / "vn-symbols-seed.json"


def date_to_utc_midnight_ms(dt: datetime) -> int:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    day = datetime(dt.year, dt.month, dt.day, tzinfo=timezone.utc)
    return int(day.timestamp() * 1000)


def load_symbols(symbols_file: Path | None) -> list[str]:
    path = symbols_file
    if path is None:
        if ACTIVE_KEYS.is_file():
            path = ACTIVE_KEYS
        elif STATIC_SYMBOLS.is_file():
            path = STATIC_SYMBOLS
        else:
            raise FileNotFoundError(
                "No symbol list. Run: npx tsx scripts/seed-stock-symbols.ts "
                "or pass --symbols-file"
            )

    data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, dict) and "symbols" in data:
        raw = data["symbols"]
        if not isinstance(raw, list):
            raise ValueError("symbols key must be an array")
        return [str(s).strip().upper() for s in raw if str(s).strip()]

    if isinstance(data, list):
        if len(data) == 0:
            return []
        if isinstance(data[0], str):
            return [str(s).strip().upper() for s in data if str(s).strip()]
        out = []
        for item in data:
            if isinstance(item, dict) and "symbol" in item:
                out.append(str(item["symbol"]).strip().upper())
        return [s for s in out if s]

    raise ValueError(f"Unrecognized JSON shape in {path}")


def _bar_is_usable(o: float, h: float, l: float, c: float, v: float) -> bool:
    """
    Same rules both importers already enforce (scripts/import-stock-bars.ts).

    VCI returns a no-trade session as the reference price in `open` with H/L/C
    zeroed, and occasionally emits high < low. Neither is a real OHLC bar and
    neither has ever reached the database, because the importer drops them. The
    fetcher used to keep them anyway, which made the manifest count rows that
    could never be written — so a backfill could not reconcile against itself.
    """
    for x in (o, h, l, c):
        if x != x or x <= 0:  # NaN or non-positive
            return False
    if v != v or v < 0:
        return False
    return h >= l


def fetch_symbol_bars(symbol: str, start_s: str, end_s: str) -> list[dict]:
    start_d = datetime.strptime(start_s, "%Y-%m-%d").date()
    end_d = datetime.strptime(end_s, "%Y-%m-%d").date()
    out: list[dict] = []
    dropped = 0
    for bar in fetch_daily_bars(symbol, start_d, end_d):
        if not _bar_is_usable(bar["open"], bar["high"], bar["low"], bar["close"], bar["volume"]):
            dropped += 1
            continue
        out.append(bar)
    if dropped:
        print(
            f"{symbol}: dropped {dropped} unusable bar(s) (no-trade session or high<low)",
            file=sys.stderr,
        )
    return out


def _manifest_row(sym: str, bars: list[dict]) -> dict:
    # Day-of-year set per calendar year. Bar counts and date bounds cannot
    # prove an import landed: a store already holding rows outside the
    # fetch window can satisfy both while missing fetched dates inside it.
    # The date set can, and folds into a 46-byte bitmap downstream.
    year_days: dict[str, list[int]] = {}
    # Canonical per-row rendering, fixed to 6 decimals so Python and
    # Postgres agree byte-for-byte. Proves the VALUES landed, not merely
    # that the dates exist — the whole point of the backfill is to correct
    # values, so date coverage alone would verify the wrong thing.
    canon: list[str] = []
    for b in bars:
        d = datetime.fromtimestamp(b["time"] / 1000, tz=timezone.utc)
        year_days.setdefault(str(d.year), []).append(d.timetuple().tm_yday)
        canon.append(
            f"{d.date().isoformat()}|{b['open']:.6f}|{b['high']:.6f}|"
            f"{b['low']:.6f}|{b['close']:.6f}|{b['volume']:.6f}"
        )
    value_checksum = (
        hashlib.md5("\n".join(sorted(canon)).encode("utf-8")).hexdigest() if bars else None
    )
    return {
        "symbol": sym,
        "bars": len(bars),
        "firstTimeMs": bars[0]["time"] if bars else None,
        "lastTimeMs": bars[-1]["time"] if bars else None,
        "yearDays": {y: sorted(set(v)) for y, v in year_days.items()},
        "valueChecksum": value_checksum,
    }


def retry_errored(
    errored: list[str],
    fetch,
    passes: int,
    wait_s: float,
    sleep_s: float,
    sleep=time.sleep,
) -> tuple[dict[str, list[dict]], list[str]]:
    """
    Re-fetch symbols whose first attempt RAISED (provider error), up to `passes`
    more times, waiting `wait_s` before each pass so a short feed outage can end.
    Symbols that answered with nothing are not retried: the feeds agree there is
    no data. Returns (recovered bars by symbol, symbols still erroring).
    """
    recovered: dict[str, list[dict]] = {}
    remaining = list(errored)
    for n in range(passes):
        if not remaining:
            break
        print(
            f"Retry pass {n + 1}/{passes}: {len(remaining)} errored symbol(s) after {wait_s:.0f}s wait.",
            file=sys.stderr,
        )
        if wait_s > 0:
            sleep(wait_s)
        still: list[str] = []
        for i, sym in enumerate(remaining):
            try:
                recovered[sym] = fetch(sym)
            except Exception as e:
                print(f"FAIL (retry) {sym}: {_safe_exc_text(e)}", file=sys.stderr)
                still.append(sym)
            if i + 1 < len(remaining) and sleep_s > 0:
                sleep(sleep_s)
        remaining = still
    return recovered, remaining


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch multi-symbol daily OHLCV (free chart feeds)")
    parser.add_argument(
        "--output",
        "-o",
        type=Path,
        default=DEFAULT_OUT,
        help="Output JSON path",
    )
    parser.add_argument(
        "--symbols-file",
        type=Path,
        default=None,
        help="JSON: {symbols: [...]} or array of tickers / objects with symbol",
    )
    parser.add_argument(
        "--calendar-days",
        type=int,
        default=200,
        help="Lookback calendar days (>= 180 recommended)",
    )
    parser.add_argument(
        "--sleep",
        type=float,
        default=0.5,
        help="Seconds between symbol requests (be polite to the free feeds)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=0,
        help="Max symbols (0 = all)",
    )
    parser.add_argument(
        "--end-date",
        type=str,
        default="",
        help=(
            "Inclusive history end as YYYY-MM-DD (UTC calendar day). "
            "Defaults to UTC today. Prefer matching latest VNINDEX session date "
            "(see: npx tsx scripts/report-bar-coverage.ts)."
        ),
    )
    parser.add_argument(
        "--start",
        type=str,
        default="",
        help=(
            "Explicit history start YYYY-MM-DD. Overrides --calendar-days. Required for "
            "backfills: an explicit range makes the same command reproducible on any day, "
            "whereas a relative window silently shifts."
        ),
    )
    parser.add_argument(
        "--format",
        choices=("json", "ndjson"),
        default="json",
        help=(
            "json = single array (default, unchanged for the daily job). "
            "ndjson = one symbol per line, streamed — required at backfill scale, where "
            "holding ~570k bars in memory before serialising is the failure mode."
        ),
    )
    parser.add_argument(
        "--manifest",
        type=Path,
        default=None,
        help="Write a per-symbol fetch manifest (counts + date spans) for reconciliation.",
    )
    parser.add_argument(
        "--max-failure-pct",
        type=float,
        default=100.0,
        help=(
            "Exit non-zero if more than this percent of symbols returned no data. "
            "Default 100 keeps the daily job's behaviour; a backfill should set it low "
            "so a partial fetch is never mistaken for a complete one."
        ),
    )
    parser.add_argument(
        "--require-settled-end",
        action="store_true",
        help=(
            "Fail if the requested end date is today or later (UTC). VCI serves a "
            "PROVISIONAL bar for a session still in progress, so a backfill run during "
            "market hours would persist a partial bar that never gets corrected once it "
            "falls outside the refresh window. Pass the last settled session instead "
            "(scripts/print-expected-session-day.ts)."
        ),
    )
    parser.add_argument(
        "--retry-errored-passes",
        type=int,
        default=0,
        help=(
            "After the main loop, re-fetch symbols whose request RAISED, this many more "
            "times. Default 0 keeps the old behaviour. Ignored with --format ndjson."
        ),
    )
    parser.add_argument(
        "--retry-wait",
        type=float,
        default=45.0,
        help="Seconds to wait before each retry pass (default 45).",
    )
    parser.add_argument(
        "--retry-file",
        type=Path,
        default=None,
        help=(
            "Optional JSON {symbols: [...]} merged into the symbol list "
            "(e.g. data/fetch-retry-queue.json from build-fetch-retry-queue.ts)."
        ),
    )
    args = parser.parse_args()

    if args.end_date.strip():
        try:
            end = datetime.strptime(args.end_date.strip(), "%Y-%m-%d").date()
        except ValueError as e:
            raise SystemExit(f"Invalid --end-date {args.end_date!r}; use YYYY-MM-DD.") from e
    else:
        end = datetime.now(timezone.utc).date()
    if args.start.strip():
        try:
            start = datetime.strptime(args.start.strip(), "%Y-%m-%d").date()
        except ValueError as e:
            raise SystemExit(f"Invalid --start {args.start!r}; use YYYY-MM-DD.") from e
        if start >= end:
            raise SystemExit(f"--start {start} must be before end {end}")
    else:
        start = end - timedelta(days=max(args.calendar_days, 180))
    start_s = start.isoformat()
    end_s = end.isoformat()

    today_utc = datetime.now(timezone.utc).date()
    if end >= today_utc:
        msg = (
            f"end date {end} is today or later (UTC {today_utc}); the final bar may be a "
            f"provisional intraday snapshot rather than a settled session."
        )
        if args.require_settled_end:
            raise SystemExit(f"Refusing to fetch: {msg}")
        print(f"Warning: {msg}", file=sys.stderr)

    symbols = load_symbols(args.symbols_file)
    if args.retry_file is not None:
        extra = load_symbols(args.retry_file)
        symbols = sorted({*symbols, *extra})
    if args.limit > 0:
        symbols = symbols[: args.limit]

    if not symbols:
        raise SystemExit("No symbols to fetch.")

    args.output.parent.mkdir(parents=True, exist_ok=True)

    result: list[dict] = []
    # Two distinct failure modes, kept apart because they need different responses:
    # `errored` means the provider raised (retryable), `empty` means it answered
    # with nothing (often a delisted or not-yet-listed symbol). Collapsing them
    # would let an all-empty fetch report symbolsFailed = 0.
    errored: list[str] = []
    empty_symbols: list[str] = []
    manifest_rows: list[dict] = []
    total_bars = 0
    ok_syms = 0

    streaming = args.format == "ndjson"
    stream = args.output.open("w", encoding="utf-8") if streaming else None

    try:
        for i, sym in enumerate(symbols):
            try:
                bars = fetch_symbol_bars(sym, start_s, end_s)
                if len(bars) < 120:
                    print(
                        f"Warning: {sym} only {len(bars)} bars (want >=120 trading days where possible).",
                        file=sys.stderr,
                    )
            except Exception as e:
                print(f"FAIL {sym}: {_safe_exc_text(e)}", file=sys.stderr)
                errored.append(sym)
                bars = []

            entry = {"symbol": sym, "bars": bars}
            if streaming:
                # One symbol per line: peak memory stays at a single symbol
                # instead of the whole universe.
                stream.write(json.dumps(entry, separators=(",", ":")) + "\n")
            else:
                result.append(entry)

            total_bars += len(bars)
            if bars:
                ok_syms += 1
            elif sym not in errored:
                empty_symbols.append(sym)
            manifest_rows.append(_manifest_row(sym, bars))

            if i + 1 < len(symbols) and args.sleep > 0:
                time.sleep(args.sleep)
    finally:
        if stream is not None:
            stream.close()

    if errored and args.retry_errored_passes > 0:
        if streaming:
            print("Retry passes skipped: not supported with --format ndjson.", file=sys.stderr)
        else:
            recovered, errored = retry_errored(
                errored,
                lambda s: fetch_symbol_bars(s, start_s, end_s),
                args.retry_errored_passes,
                args.retry_wait,
                args.sleep,
            )
            for entry in result:
                bars = recovered.get(entry["symbol"])
                if bars is None:
                    continue
                entry["bars"] = bars
                total_bars += len(bars)
                if bars:
                    ok_syms += 1
                else:
                    empty_symbols.append(entry["symbol"])
            manifest_rows = [
                _manifest_row(r["symbol"], recovered[r["symbol"]]) if r["symbol"] in recovered else r
                for r in manifest_rows
            ]
            if recovered:
                print(f"Recovered on retry: {', '.join(sorted(recovered))}", file=sys.stderr)

    if not streaming:
        args.output.write_text(json.dumps(result, indent=2), encoding="utf-8")

    print(
        f"Wrote {len(symbols)} symbols, {total_bars} total bars ({ok_syms} non-empty) "
        f"to {args.output.resolve()} [{args.format}]",
        file=sys.stderr,
    )

    if args.manifest is not None:
        args.manifest.parent.mkdir(parents=True, exist_ok=True)
        args.manifest.write_text(
            json.dumps(
                {
                    "capturedAt": datetime.now(timezone.utc).isoformat(),
                    "command": " ".join(sys.argv),
                    "params": {
                        "start": start_s,
                        "end": end_s,
                        "format": args.format,
                        "sleepSeconds": args.sleep,
                        "maxFailurePct": args.max_failure_pct,
                    },
                    "totals": {
                        "symbolsRequested": len(symbols),
                        "symbolsWithData": ok_syms,
                        # Anything without data, however it got there. Consumers
                        # must not infer completeness from `erroredSymbols` alone.
                        "symbolsFailed": len(symbols) - ok_syms,
                        "symbolsErrored": len(errored),
                        "symbolsEmpty": len(empty_symbols),
                        "totalBars": total_bars,
                    },
                    "failedSymbols": sorted({*errored, *empty_symbols}),
                    "erroredSymbols": errored,
                    "emptySymbols": empty_symbols,
                    "perSymbol": manifest_rows,
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        print(f"Wrote manifest to {args.manifest.resolve()}", file=sys.stderr)

    if errored:
        print(f"Errored symbols ({len(errored)}): {', '.join(errored)}", file=sys.stderr)
    if empty_symbols:
        print(
            f"Empty (no data, no error) symbols ({len(empty_symbols)}): {', '.join(empty_symbols)}",
            file=sys.stderr,
        )

    # A partial fetch must never be handed downstream as a complete one.
    empty = len(symbols) - ok_syms
    empty_pct = (empty / len(symbols) * 100.0) if symbols else 0.0
    if empty_pct > args.max_failure_pct:
        raise SystemExit(
            f"{empty}/{len(symbols)} symbols ({empty_pct:.1f}%) returned no data, "
            f"over the --max-failure-pct {args.max_failure_pct} threshold. "
            f"Refusing to report success."
        )


if __name__ == "__main__":
    main()
