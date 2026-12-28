"""Sliding-window rate limiting."""
import time


class RateLimiter:
    """Allow at most `limit` calls per `window` seconds.

    One limiter is shared by every thread that sends through the same channel.
    """

    def __init__(self, limit: int, window: float = 60.0, clock=time.monotonic):
        self._limit = limit
        self._window = window
        self._clock = clock
        self._calls: list[float] = []

    def allow(self) -> bool:
        """Record a call and return True if it fits in the current window."""
        now = self._clock()
        self._calls = [t for t in self._calls if now - t < self._window]
        if len(self._calls) < self._limit:
            self._record(now)
            return True
        return False

    def _record(self, now: float) -> None:
        self._calls.append(now)
