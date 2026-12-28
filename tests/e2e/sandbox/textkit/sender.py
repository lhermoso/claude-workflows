"""Message sending behind a rate limit."""
from concurrent.futures import ThreadPoolExecutor

from textkit.ratelimit import RateLimiter


class Sender:
    """Deliver messages through `transport`, dropping what exceeds the limit."""

    def __init__(self, transport, limiter: RateLimiter):
        self._transport = transport
        self._limiter = limiter

    def send(self, message: str) -> bool:
        if not self._limiter.allow():
            return False
        self._transport(message)
        return True

    def send_all(self, messages, workers: int = 8) -> int:
        """Send `messages` from a thread pool and return how many went out."""
        with ThreadPoolExecutor(max_workers=workers) as pool:
            return sum(pool.map(self.send, messages))
