import unittest
from inventory import reserve


class InventoryTest(unittest.TestCase):
    def test_success(self):
        stock = {"example": 5}
        self.assertEqual(reserve(stock, "example", 2), 3)

    @unittest.skip("requires a separately configured integration service")
    def test_remote_inventory(self):
        pass
