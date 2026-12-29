"""Zbiór cen EK 700+ (bez sieci)."""

import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

import collector
from client import Blocked
from store import Store

NOW = datetime(2026, 12, 29, 12, tzinfo=timezone.utc)


def item(aid, level=800, hours=5, status="active"):
    return {"auction_id": aid, "character_name": f"Knight {aid}", "current_bid_tc": None, "level": level, "vocation": "Elite Knight",
            "world": "Vunira", "status": status, "minimum_bid_tc": 1000,
            "ends_at": (NOW + timedelta(hours=hours)).isoformat()}


class Client:
    def __init__(self, items, results=None, fail=None):
        self.items, self.results, self.fail, self.asked = items, results or {}, fail, []

    def get(self, path):
        self.asked.append(path)
        if self.fail:
            raise self.fail
        if path.startswith("/auctions/current"):
            return {"items": self.items}
        aid = int(path.rsplit("/", 1)[1])
        return {"auction": {"auction_id": aid, **self.results.get(aid, {"status": "active"})}}


def described(records, now, wiki=None):
    for _, d in records:
        d.update(details_version=collector.auction_details.VERSION, charms={"x": 1}, sword=120)


@mock.patch("collector.live_feed.details", lambda item, doc: {})
@mock.patch("collector.auction_details.enrich", described)
class CollectorTests(unittest.TestCase):
    def setUp(self):
        self.store = Store(":memory:")

    def rows(self):
        return self.store.db.execute("SELECT * FROM market ORDER BY auction_id").fetchall()

    def test_collects_only_near_high_level_knights(self):
        client = Client([item(1), item(2, level=650), item(3, hours=200), item(4, status="ended")])
        collector.collect(self.store, NOW, client)
        self.assertEqual([r["auction_id"] for r in self.rows()], [1])
        self.assertNotIn("charms", self.rows()[0]["details"])
        client.asked.clear()
        collector.collect(self.store, NOW, client)
        self.assertEqual(len(client.asked), 1, "znanej aukcji nie pobiera drugi raz")

    def test_limits_new_descriptions_per_run(self):
        client = Client([item(i) for i in range(1, 30)])
        collector.collect(self.store, NOW, client)
        self.assertEqual(len(self.rows()), collector.NEW_PER_RUN)

    def test_failed_descriptions_do_not_block_the_rest(self):
        client = Client([item(i) for i in range(1, 12)])
        only_high = lambda records, now, wiki=None: [
            d.update(details_version=collector.auction_details.VERSION)
            for row, d in records if row["auction_id"] > collector.NEW_PER_RUN]
        with mock.patch("collector.auction_details.enrich", only_high):
            collector.collect(self.store, NOW, client)
            collector.collect(self.store, NOW + timedelta(minutes=30), client)
        self.assertEqual([r["auction_id"] for r in self.rows()], [9, 10, 11])

    def test_result_and_give_up(self):
        collector.collect(self.store, NOW, Client([item(1), item(2)]))
        later = NOW + timedelta(hours=6)
        sold = {1: {"status": "ended", "winning_bid_tc": 5200}}
        collector.collect(self.store, later, Client([], sold))
        self.assertEqual([(r["status"], r["price"]) for r in self.rows()],
                         [("sold", 5200), (None, None)])
        collector.collect(self.store, NOW + timedelta(days=9), Client([], sold))
        self.assertEqual(self.rows()[1]["status"], "unknown")
        self.assertEqual(collector.summary(self.store)["sold"], 1)

    def test_refusal_is_not_swallowed(self):
        with self.assertRaises(Blocked):
            collector.collect(self.store, NOW, Client([], fail=Blocked("429")))


if __name__ == "__main__":
    unittest.main()
