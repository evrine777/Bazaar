import json
import unittest
from datetime import datetime, timezone, timedelta
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlparse

import bazaar_hunter
import config
import export
import features
import live_feed
import monitor
import scoring
import valuation
from store import Store


class Weapons(unittest.TestCase):
    def test_union_and_threshold(self):
        client = live_feed.Feed()
        client.get = Mock(side_effect=[
            dict(items=[dict(auction_id=i) for i in ids], total=2)
            for ids in ((1, 2), (2, 3))])
        self.assertEqual([it["auction_id"] for it in client.listings()], [1, 2, 3])
        self.assertEqual([parse_qs(urlparse(c.args[0]).query)["skill_min"][0]
                          for c in client.get.call_args_list],
                         [f"{w}:{m}" for w, m in config.skill_limits().items()])
        with patch.object(config, "MIN_AXE", 123):
            self.assertEqual(config.qualified(dict(axe=122, sword=128)), ["sword"])
            self.assertEqual(config.qualified(dict(axe=123, sword=40)), ["axe"])
            self.assertEqual(config.qualified(dict(axe=123, sword=128)), ["axe", "sword"])

    def test_scoring_and_comparables(self):
        w = scoring.load_weights()
        points = lambda x: scoring.score(x, {}, None, True, w)
        base = dict(level=810, boss=9500, charm=10000)
        a = dict(base, weapon="axe", axe=124, sword=19)
        b = dict(base, weapon="sword", axe=19, sword=124)
        self.assertEqual(points(a)[0], points(b)[0])
        self.assertEqual(points(a)[1]["axe"], points(b)[1]["sword"])
        self.assertNotIn("sword", points(a)[1])
        self.assertLess(points(dict(a, charm=1000, boss=0))[0], points(a)[0])
        sales = [dict(x, end="2026-12-10") for x in (a, b)]
        index = valuation.Comparables(sales)
        self.assertEqual(index.find(a, "2026-12-12"), sales[:1])
        self.assertEqual(index.find(b, "2026-12-12"), sales[1:])
        x = features.from_archive(dict(level=810, world="A"), dict(skills={
            "sword_fighting": [19], "axe_fighting": [124]}))
        self.assertEqual((x["axe"], x["sword"]), (124, 19))

    @patch("live_feed.auction_details.enrich")
    @patch("live_feed.Client.worlds", return_value={})
    def test_profiles_with_shared_id(self, *_):
        now = datetime.now(timezone.utc)
        client = Mock()
        item = dict(auction_id=7, character_name="One", vocation="Elite Knight", level=810,
                    world="Celesta", minimum_bid_tc=10000, current_bid_tc=None, status="active",
                    last_scraped_at=now.isoformat(), primary_skill="axe_fighting",
                    primary_skill_level=125, ends_at=(now+timedelta(days=1)).isoformat())
        client.listings.return_value = [item]
        self.assertIsNone(live_feed.details(item, {})["sword"])
        client.get.return_value = dict(auction=dict(auction_id=7, charm_points_spent=9000,
            charm_points_available=1000, boss_points=8200),
            skills=[dict(skill="sword_fighting", level=126), dict(skill="axe_fighting", level=125)])
        store = Store(":memory:")
        self.assertEqual(live_feed.scan(store, client, now), [7])
        def rows(w):
            return bazaar_hunter.ranking(store, None, False, weapon=w)
        data = export.build(store, monitor.State(store), rows("sword"), None, True, now, rows("axe"))
        json.dumps(data, allow_nan=False)
        a, b = data["axe_auctions"][0], data["auctions"][0]
        self.assertEqual((a["axe"], a["sword"], a["charm"], a["boss"]), (125, 126, 10000, 8200))
        self.assertIn("axe", a["parts"])
        self.assertIn("sword", b["parts"])
        self.assertIn("Axe 125", monitor.skill_text(a))
        self.assertIn("Sword 126", monitor.skill_text(b))
