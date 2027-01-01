from __future__ import annotations

import hmac
import json
import logging
import re
import sys
import threading
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from config import SETTINGS

LOGGER = logging.getLogger("lemegeton.market-data")
MAX_BODY_BYTES = 16 * 1024
SYMBOL_PATTERN = re.compile(r"^[A-Z0-9.^=_-]{1,24}$")
RANGES = {"1D", "5D", "1M", "3M", "6M", "YTD", "1Y", "5Y", "MAX"}
PROVIDERS = {"yfinance", "openbb-cboe"}
CAPACITY = threading.BoundedSemaphore(SETTINGS.market_data_max_workers)


def _json_bytes(payload: Any) -> bytes:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def _range_period(value: str) -> tuple[str, str, date]:
    today = date.today()
    starts = {
        "1D": today - timedelta(days=1),
        "5D": today - timedelta(days=5),
        "1M": today - timedelta(days=31),
        "3M": today - timedelta(days=93),
        "6M": today - timedelta(days=186),
        "YTD": date(today.year, 1, 1),
        "1Y": today - timedelta(days=366),
        "5Y": today - timedelta(days=365 * 5),
        "MAX": today - timedelta(days=365 * 30),
    }
    periods = {"1D": ("1d", "5m"), "5D": ("5d", "15m"), "1M": ("1mo", "1d"), "3M": ("3mo", "1d"),
               "6M": ("6mo", "1d"), "YTD": ("ytd", "1d"), "1Y": ("1y", "1d"),
               "5Y": ("5y", "1wk"), "MAX": ("max", "1mo")}
    period, interval = periods[value]
    return period, interval, starts[value]


def _value(value: Any) -> float | None:
    try:
        number = float(value)
        return number if number == number and abs(number) != float("inf") else None
    except (TypeError, ValueError):
        return None


def _normalise_frame(frame: Any) -> list[dict[str, Any]]:
    if frame is None or getattr(frame, "empty", True):
        return []
    columns = {str(column).strip().lower().replace(" ", "_"): column for column in frame.columns}
    bars: list[dict[str, Any]] = []
    for index, row in frame.iterrows():
        timestamp = getattr(index, "timestamp", None)
        if callable(timestamp):
            time_value = int(timestamp())
        else:
            raw_date = row.get(columns.get("date")) if "date" in columns else index
            try:
                time_value = int(raw_date.timestamp())
            except (AttributeError, TypeError, ValueError, OSError):
                try:
                    time_value = int(datetime.fromisoformat(str(raw_date)).replace(tzinfo=timezone.utc).timestamp())
                except ValueError:
                    continue
        def field(name: str, fallback: str | None = None) -> float | None:
            column = columns.get(name) or (columns.get(fallback) if fallback else None)
            return _value(row.get(column)) if column is not None else None
        open_value = field("open")
        high_value = field("high")
        low_value = field("low")
        close_value = field("close", "adj_close")
        volume_value = field("volume") or 0.0
        if None in (open_value, high_value, low_value, close_value):
            continue
        bars.append({
            "time": time_value, "open": open_value, "high": high_value,
            "low": low_value, "close": close_value, "volume": volume_value,
        })
    bars.sort(key=lambda item: item["time"])
    return bars[-SETTINGS.market_data_max_bars:]


def _yfinance_history(symbol: str, range_name: str) -> dict[str, Any]:
    import yfinance as yf

    period, interval, _ = _range_period(range_name)
    ticker = yf.Ticker(symbol)
    frame = ticker.history(period=period, interval=interval, auto_adjust=False, actions=False, raise_errors=False)
    currency: str | None = None
    try:
        currency = ticker.fast_info.get("currency")
    except Exception:
        pass
    return {"bars": _normalise_frame(frame), "currency": currency, "source": "yfinance"}


def _openbb_history(symbol: str, range_name: str, provider: str) -> dict[str, Any]:
    from openbb import obb

    _, _, start = _range_period(range_name)
    if provider != "openbb-cboe":
        raise ValueError("The configured OpenBB history provider is not supported.")
    result = obb.cboe.equity.historical(
        symbol=symbol,
        start_date=start.isoformat(),
        provider="cboe",
    )
    frame = result.to_dataframe()
    return {"bars": _normalise_frame(frame), "currency": None, "source": "OpenBB CBOE"}


def fetch_history(payload: dict[str, Any]) -> dict[str, Any]:
    symbol = str(payload["symbol"]).strip().upper()
    provider = str(payload["provider"])
    range_name = str(payload["range"])
    if not SYMBOL_PATTERN.fullmatch(symbol) or provider not in PROVIDERS or range_name not in RANGES:
        raise ValueError("Invalid market history request.")
    result = _yfinance_history(symbol, range_name) if provider == "yfinance" else _openbb_history(symbol, range_name, provider)
    if not result["bars"]:
        raise ValueError("The selected provider returned no historical price data for this symbol.")
    return result


class MarketDataServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class MarketDataHandler(BaseHTTPRequestHandler):
    server_version = "LemegetonMarketData/3.0"
    sys_version = ""

    def log_message(self, _format: str, *_args: Any) -> None:
        return

    def _send(self, status: int, payload: dict[str, Any]) -> None:
        body = _json_bytes(payload)
        if len(body) > 5 * 1024 * 1024:
            status = 502
            body = _json_bytes({"error": "The market data response exceeded its limit."})
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send(200, {"status": "ok"})
        else:
            self._send(404, {"error": "Route not found."})

    def do_POST(self) -> None:
        if self.path != "/history":
            self._send(404, {"error": "Route not found."})
            return
        expected = SETTINGS.market_data_worker_token
        supplied = self.headers.get("Authorization", "")
        if not expected or not hmac.compare_digest(supplied, "Bearer " + expected):
            self._send(401, {"error": "Unauthorized."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send(400, {"error": "Invalid request size."})
            return
        if length < 2 or length > MAX_BODY_BYTES:
            self._send(413, {"error": "The market history request is too large."})
            return
        if not CAPACITY.acquire(timeout=2):
            self._send(503, {"error": "The market data worker is busy. Retry shortly."})
            return
        try:
            raw = self.rfile.read(length)
            payload = json.loads(raw.decode("utf-8"))
            if not isinstance(payload, dict):
                raise ValueError("Invalid market history request.")
            self._send(200, fetch_history(payload))
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as error:
            self._send(400, {"error": str(error)[:240]})
        except Exception as error:
            LOGGER.warning("Market data request failed: %s", type(error).__name__)
            self._send(502, {"error": "The selected market data provider is temporarily unavailable."})
        finally:
            CAPACITY.release()


def serve() -> None:
    if len(SETTINGS.market_data_worker_token.encode("utf-8")) < 32:
        raise RuntimeError("MARKET_DATA_WORKER_TOKEN must contain at least 32 bytes.")
    server = MarketDataServer((SETTINGS.market_data_host, SETTINGS.market_data_port), MarketDataHandler)
    LOGGER.info("Market data worker listening on %s:%s", SETTINGS.market_data_host, SETTINGS.market_data_port)
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if len(sys.argv) > 1 and sys.argv[1] == "serve":
        serve()
    else:
        raise SystemExit("Usage: python market_data.py serve")
