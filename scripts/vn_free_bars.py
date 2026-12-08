#!/usr/bin/env python3
"""
Daily OHLCV for Vietnamese equities and indices from free, keyless chart APIs.

Replaces vnstock, whose 4.x line stopped authenticating on 2026-11-10 (the vendor
index now answers HTTP 410 and generation 6 requires a paid account).

Sources, tried in order — each is the public chart feed behind a broker's web app:
  1. VNDirect dchart   https://dchart-api.vndirect.com.vn/dchart/history
  2. DNSE / Entrade    https://services.entrade.com.vn/chart-api/v2/ohlcs/{stock|index}

Basis, checked 2026-12-08 against the series vnstock/VCI produced (what the DB holds):
  - prices back-adjusted for splits AND cash dividends, in thousands of VND
    (FPT 2024-01..2026-12: VNDirect, DNSE and KBS agree within 0.06%);
  - equity volume RAW (identical across all three feeds);
  - VNINDEX: prices identical; VNDirect volume matches KBS, DNSE's differs
    (DNSE includes put-through on some days) — so DNSE is only a fallback.

These endpoints are undocumented and carry no service contract: treat any change
in shape as a hard error (raise), never as "no data".

Each returned bar carries `source`, so the importers can record which feed wrote it.
"""
from __future__ import annotations

import math
import time
from datetime import date, datetime, timedelta, timezone

import requests

VN_TZ = timezone(timedelta(hours=7))
TIMEOUT_S = 20
RETRIES = 3
HEADERS = {
    # Generic client name; some feeds reject requests without a User-Agent.
    "User-Agent": "Mozilla/5.0 (compatible; eod-bar-import)",
    # No Accept header: VNDirect answers 406 to `Accept: application/json`.
}

SOURCE_VNDIRECT = "vndirect:dchart"
SOURCE_DNSE = "dnse:entrade"

INDEX_SYMBOLS = frozenset({"VNINDEX", "VN30", "HNXINDEX", "HNX30", "UPCOMINDEX"})


class FeedError(RuntimeError):
    """The feed failed or answered in an unexpected shape (retryable / try next feed)."""


def _epoch(d: date, end_of_day: bool = False) -> int:
    t = datetime(d.year, d.month, d.day, 23 if end_of_day else 0, 59 if end_of_day else 0, tzinfo=VN_TZ)
    return int(t.timestamp())


def _vn_session_day(ts: int) -> date:
    """Feed timestamps are VN-local midnight (VNDirect) or 09:00 (DNSE): take the VN day."""
    return datetime.fromtimestamp(ts, tz=VN_TZ).date()


def _get_json(url: str, params: dict) -> object:
    last: Exception | None = None
    for attempt in range(RETRIES):
        try:
            r = requests.get(url, params=params, headers=HEADERS, timeout=TIMEOUT_S)
            if r.status_code == 429 or r.status_code >= 500:
                raise FeedError(f"HTTP {r.status_code}")
            if r.status_code != 200:
                # 4xx other than 429 will not improve on retry.
                raise FeedError(f"HTTP {r.status_code} (not retried)")
            return r.json()
        except (requests.RequestException, ValueError, FeedError) as e:
            last = e
            if "not retried" in str(e):
                break
            time.sleep(1.5 * (attempt + 1))
    raise FeedError(f"{url}: {last}")


def _tv_arrays_to_bars(j: object, source: str, start: date, end: date) -> list[dict]:
    """TradingView-style {t,o,h,l,c,v} arrays -> bars within [start, end] (VN days)."""
    if not isinstance(j, dict):
        raise FeedError(f"{source}: expected object, got {type(j).__name__}")
    keys = ("t", "o", "h", "l", "c", "v")
    if j.get("s") == "no_data" or (all(k in j for k in keys) and len(j["t"]) == 0):
        return []
    if not all(isinstance(j.get(k), list) for k in keys):
        raise FeedError(f"{source}: missing arrays, keys={sorted(j)[:10]}")
    n = len(j["t"])
    if any(len(j[k]) != n for k in keys):
        raise FeedError(f"{source}: ragged arrays")

    by_day: dict[date, dict] = {}
    for i in range(n):
        try:
            day = _vn_session_day(int(j["t"][i]))
            o, h, lo, c, v = (float(j[k][i]) for k in ("o", "h", "l", "c", "v"))
        except (TypeError, ValueError) as e:
            raise FeedError(f"{source}: bad value at {i}: {e}") from e
        if not all(math.isfinite(x) for x in (o, h, lo, c, v)):
            raise FeedError(f"{source}: non-finite value at {i}")
        if day < start or day > end:
            continue
        # Same contract as the old fetchers: time = session day as UTC-midnight epoch ms.
        ms = int(datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp() * 1000)
        by_day[day] = {"time": ms, "open": o, "high": h, "low": lo, "close": c, "volume": v, "source": source}
    return [by_day[d] for d in sorted(by_day)]


def _fetch_vndirect(symbol: str, start: date, end: date) -> list[dict]:
    j = _get_json(
        "https://dchart-api.vndirect.com.vn/dchart/history",
        {"resolution": "D", "symbol": symbol, "from": _epoch(start), "to": _epoch(end, True)},
    )
    return _tv_arrays_to_bars(j, SOURCE_VNDIRECT, start, end)


def _fetch_dnse(symbol: str, start: date, end: date) -> list[dict]:
    kind = "index" if symbol in INDEX_SYMBOLS else "stock"
    j = _get_json(
        f"https://services.entrade.com.vn/chart-api/v2/ohlcs/{kind}",
        {"symbol": symbol, "resolution": "1D", "from": _epoch(start), "to": _epoch(end, True)},
    )
    return _tv_arrays_to_bars(j, SOURCE_DNSE, start, end)


def fetch_daily_bars(symbol: str, start: date, end: date) -> list[dict]:
    """
    Daily bars for `symbol` over [start, end] (inclusive, VN session days), oldest first.

    VNDirect first; DNSE when VNDirect errors or returns nothing. Raises FeedError
    only when every feed errored — an empty list means the feeds agree there is no
    data (e.g. a delisted or suspended symbol), which callers report separately.
    """
    symbol = symbol.strip().upper()
    errors: list[str] = []
    for fetch in (_fetch_vndirect, _fetch_dnse):
        try:
            bars = fetch(symbol, start, end)
        except FeedError as e:
            errors.append(str(e))
            continue
        if bars:
            return bars
    if len(errors) == 2:
        raise FeedError(f"{symbol}: all feeds failed: {' | '.join(errors)}")
    return []
