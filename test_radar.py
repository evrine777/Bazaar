import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from datetime import timedelta

from test_bazaar_hunter import auction, NOW
from test_collector import item
from store import Store
from client import Blocked
import collector
import monitor
import decision
import export
import flips
import similarity


class RadarTests(unittest.TestCase):
    def test_require_fresh_confirmed_positive_room(self):
        s = monitor.load_settings()
        for kw in [dict(transfer_kind="unknown"), dict(extra_cost=None), dict(bid=11000),
                   dict(source_at=None), dict(market_bid=8900), dict(confidence="słaba"),
                   dict(similar={"median": 11000}), dict(score=44)]:
            self.assertFalse(monitor.plan([auction(**kw)], {}, s, NOW), kw)
        for hours, age in [(1, 30), (6, 90), (7, 240)]:
            row = auction(hours=hours, source_at=(NOW-timedelta(minutes=age)).isoformat())
            self.assertTrue(monitor.plan([row], {}, s, NOW))
            row["source_at"] = (NOW-timedelta(minutes=age, seconds=1)).isoformat()
            self.assertFalse(monitor.plan([row], {}, s, NOW))
        self.assertEqual(decision.ceiling(auction(extra_cost=750, market_bid=10000), 10500), 9750)
        self.assertTrue(monitor.plan([auction(value=11500, similar={"median": 10000})], {}, s, NOW))

    def test_preserve_last_good_on_failure(self):
        state = monitor.State(Store(":memory:"))
        state.set("fails", 2)
        state.set("blocked_until", "2027-01-01T22:00:00Z")
        with tempfile.TemporaryDirectory() as folder:
            p = str(Path(folder)/"data.json")
            self.assertFalse(export.failed_attempt(state, NOW, p))
            old = {"schema": 1, "status": {"last_ok": "old"}, "generated_at": "old", "auctions": [auction()]}
            export.write(old, p)
            self.assertTrue(export.failed_attempt(state, NOW, p))
            new = json.loads(Path(p).read_text())
            self.assertEqual(new["auctions"], old["auctions"])
            self.assertEqual(new["status"]["last_ok"], "old")
            self.assertFalse(new["status"]["fresh"])
            self.assertEqual(new["status"]["failures"], 2)

    def test_many_pages_and_limit(self):
        c = Mock()
        c.get.side_effect = [dict(items=[item(1),item(2)],total=4),
                             dict(items=[item(3),item(4, hours=96)],total=4)]
        from test_collector import NOW as start
        items, pages, partial = collector.nearby(c, start)
        self.assertEqual((len(items),pages,partial), (3,2,False))
        self.assertIn("page=2&",c.get.call_args.args[0])
        c.get.side_effect = [dict(items=[item(1)],total=5)] * 4
        self.assertEqual(collector.nearby(c,start)[1:], (2,True))
        c.get.side_effect = [dict(items=[item(1)],total=5),Blocked("429")]
        with self.assertRaises(Blocked):
            collector.nearby(c,start)
        c.get.side_effect = [dict(items=[item(i)],total=100) for i in range(10)]
        self.assertEqual(collector.nearby(c,start)[1:], (collector.PAGE_LIMIT,True))

    def test_unsold_does_not_change_flip_price(self):
        from test_flips import FlipsTest
        ft=FlipsTest()
        ft.setUp()
        ft.sold.extend([("xx",*ft.sold[0][1:8],None,*ft.sold[0][9:])]*7)
        data = ft.build(ft.it)
        r=data["rows"][0]
        self.assertEqual((r["n"], r["mid"], r["sales_n"],r["unsold_n"],data["history"]),(5,300,5,7,5))
        end = (NOW-timedelta(hours=2)).isoformat()
        raw = dict(live=False,cancelled=False,has_been_bidded=False,bid_value=120000,
                   auction_end=end,scraped_at=end,character_name="Foo",world="Alpha",level=810,
                   vocation="Elite Knight",details=json.dumps(dict(general={},skills={"sword_fighting":[123]})))
        self.assertIsNone(flips.archived(raw,NOW-timedelta(days=1),NOW,True)[8])
        self.assertIsNone(flips.archived(dict(raw,has_been_bidded=None),NOW-timedelta(days=1),NOW,True))

    def test_matches_never_look_ahead(self):
        x = dict(name="A",level=800,sword=124,charm=10000,boss=5000,greater_gems=10,world="Alpha",
                 price=1000,end="2026-12-10")
        rows=[dict(x,name=str(i),price=500+i*100,end="2026-12-08") for i in range(5)]
        all_rows=rows+[dict(x,name="late",price=80000,end="2026-12-11"),dict(x,price=60000)]
        self.assertEqual(similarity.alternative(x,all_rows,x["end"]),700)
        self.assertIsNone(similarity.alternative(x,rows[:4]+[rows[0]],x["end"]))
        self.assertEqual(len(similarity.closest(x,all_rows,x["end"],20)),5)
        index = Mock()
        index.find.return_value=all_rows
        stats=similarity.study([x],index,"2026-12-12",(45,90,180))
        self.assertEqual(stats["n"],1)
        self.assertEqual(stats["weighted"]["error"],.3)
        self.assertEqual(stats["baseline"]["error"],.3)
