"""HTTP helpers: retries, polite rate limiting and a clear user agent."""
from __future__ import annotations

import logging
import time
from collections import defaultdict

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

log = logging.getLogger(__name__)

USER_AGENT = "becc-power-monitor/0.1 (Bayes Energy & Commodities Club, student research)"


def session() -> requests.Session:
    s = requests.Session()
    retry = Retry(total=4, backoff_factor=2, status_forcelist=(429, 500, 502, 503, 504))
    s.mount("https://", HTTPAdapter(max_retries=retry))
    s.headers.update({"User-Agent": USER_AGENT, "Accept": "application/json"})
    return s


class RateLimiter:
    """Minimum spacing between calls to the same key (e.g. one Energy-Charts endpoint).

    Energy-Charts allows 2 requests per minute per endpoint, so the default gap is 31 s.
    """

    def __init__(self, min_gap_s: float = 31.0):
        self.min_gap_s = min_gap_s
        self._last: dict[str, float] = defaultdict(float)

    def wait(self, key: str) -> None:
        gap = time.monotonic() - self._last[key]
        if gap < self.min_gap_s:
            pause = self.min_gap_s - gap
            log.debug("rate limit %s: sleeping %.1fs", key, pause)
            time.sleep(pause)
        self._last[key] = time.monotonic()


def get_json(sess: requests.Session, url: str, params: dict | None = None, timeout: int = 60):
    r = sess.get(url, params=params, timeout=timeout)
    r.raise_for_status()
    return r.json()
