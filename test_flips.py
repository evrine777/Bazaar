import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock

import flips


class FlipsTest(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 27, tzinfo=timezone.utc)
        self.it = dict(auction_id=7, character_name="One", vocation="Paladin", level=305,
                       world="A", minimum_bid_tc=10000, current_bid_tc=None, status="active",
                       last_scraped_at=self.now.isoformat(), primary_skill="distance_fighting",
                       primary_skill_level=111, ends_at=(self.now+timedelta(days=1)).isoformat())
        self.worlds = {"A": dict(pvp_type="optional", battleye_date="release", transfer_type="regular")}
        self.sold = [(str(i), "A", "RP", 300, "distance_fighting", 110, 0, 0,
                      i*100, "2026-12-01", 28) for i in range(1, 6)]

    def build(self, *rows):
        return flips.build(dict(items=list(rows), at=self.now.isoformat(), total=len(rows), partial=False),
                           self.sold, self.worlds)

    def test_budget_and_stale(self):
        d = self.build(self.it, dict(self.it, auction_id=8, current_bid_tc=10000),
                       dict(self.it, auction_id=9, current_bid_tc=9999),
                       dict(self.it, auction_id=10, ends_at=self.now.isoformat()),
                       dict(self.it, auction_id=11, last_scraped_at="2026-12-26T14:00:00Z"))
        self.assertEqual([r["id"] for r in d["rows"]], [7, 9])
        self.assertTrue(d["partial"])
        self.assertEqual(d["skipped"], 1)

    def test_quartiles_and_dedup(self):
        self.sold.extend([self.sold[0], ("one", *self.sold[0][1:]),
                          ("x", "A", "ED", 305, "magic_level", 111, None, None, 57, "", 111)])
        row = self.build(self.it)["rows"][0]
        self.assertEqual((row["n"], row["low"], row["mid"], row["high"]), (5, 200, 300, 400))

    def test_small_sample_and_wrong_skill(self):
        self.sold.pop()
        self.assertNotIn("mid", self.build(self.it)["rows"][0])
        self.assertEqual(self.build(dict(self.it, primary_skill="axe_fighting"))["rows"][0]["n"], 0)

    def test_professions(self):
        for voc, tier in zip(["Knight", "Royal Paladin", "Druid", "Master Sorcerer", "Exalted Monk"],
                             ["EK", "RP", "ED", "MS", "EM"]):
            self.assertEqual(flips.vocation(voc), tier)

    def test_overlapping_pages(self):
        client = Mock()
        items = [dict(auction_id=i, level=70-i) for i in range(52)]
        client.get.side_effect = [dict(items=items[:50], total=52), dict(items=items[49:], total=3)]
        market = flips.collect(client)
        self.assertEqual(len(market["items"]), 52)
        self.assertFalse(market["partial"])
        self.assertIn("max_level=21", client.get.call_args.args[0])

    def test_no_asking_prices(self):
        self.assertIsNone(flips.archived(dict(live=False, cancelled=False, details="{}",
                                              has_been_bidded=False), self.now, self.now))

    def test_respect_block(self):
        client, state = Mock(), Mock()
        state.get.return_value = None
        with unittest.mock.patch("flips.collect", side_effect=flips.Blocked):
            with self.assertRaises(flips.Blocked):
                flips.publish(client, state, 12)
        self.assertEqual(state.set.call_args.args[0], "flip_pause")
        client.worlds.assert_not_called()
