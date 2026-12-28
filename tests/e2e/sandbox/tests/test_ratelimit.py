import unittest

from textkit.ratelimit import RateLimiter
from textkit.sender import Sender


class FakeClock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


class RateLimiterTests(unittest.TestCase):
    def test_allows_up_to_the_limit(self):
        limiter = RateLimiter(limit=3, clock=FakeClock())
        self.assertEqual([limiter.allow() for _ in range(5)], [True, True, True, False, False])

    def test_window_slides(self):
        clock = FakeClock()
        limiter = RateLimiter(limit=1, window=10.0, clock=clock)
        self.assertTrue(limiter.allow())
        self.assertFalse(limiter.allow())
        clock.now = 10.0
        self.assertTrue(limiter.allow())


class SenderTests(unittest.TestCase):
    def test_messages_over_the_limit_are_dropped(self):
        sent = []
        sender = Sender(sent.append, RateLimiter(limit=2, clock=FakeClock()))
        self.assertEqual([sender.send(m) for m in "abc"], [True, True, False])
        self.assertEqual(sent, ["a", "b"])


if __name__ == "__main__":
    unittest.main()
