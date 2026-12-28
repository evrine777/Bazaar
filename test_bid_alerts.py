import sqlite3
import unittest
from datetime import datetime, timedelta, timezone

import bid_alerts
from store import Store

NOW = datetime(2026, 12, 28, 12, tzinfo=timezone.utc)

def row(bid=9000, bid_type="Current Bid", **kw):
    return dict(id=1, bid=bid, bid_type=bid_type, transfer="NIE", score=12,
                max_bid=7000, end_utc=(NOW+timedelta(days=1)).isoformat(), **kw)

class BidAlerts(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.executescript(bid_alerts.SCHEMA)

    def plan(self, rows, events=None):
        return bid_alerts.merge(self.db, rows, events if events is not None else [], NOW)

    def deliver(self, events):
        with self.db:
            for e in events:
                bid_alerts.mark(self.db, e)

    def test_baseline_and_all_ranking_changes(self):
        self.assertEqual(self.plan([row()]), [])
        e, = self.plan([row(9500)])
        self.assertEqual((e["type"], e["previous"]), ("bid", 9000))
        self.deliver([e])
        self.assertEqual(self.plan([row(9500)]), [])
        e, = self.plan([row(10000)])
        self.assertEqual(e["previous"], 9500)

    def test_same_amount_first_bid(self):
        self.plan([row(bid_type="Minimum Bid")])
        e, = self.plan([row()])
        self.assertTrue(e["first_bid"])
        self.assertIsNone(e["previous"])
        self.deliver([e])
        self.assertEqual(self.plan([row()]), [])

    def test_failed_delivery_does_not_consume_change(self):
        self.plan([row()])
        first = self.plan([row(10000)])
        self.assertEqual(first, self.plan([row(10000)]))
        self.deliver(first)
        self.assertEqual(self.plan([row(10000)]), [])

    def test_merge_and_keep_existing_marks(self):
        self.plan([row()])
        current = row(9500)
        e, = self.plan([current], [{"row": current, "type": "ending", "marks": ["end:24"], "previous": None}])
        self.assertEqual(e["type"], "bid")
        self.assertEqual(e["previous"], 9000)
        self.assertEqual(e["marks"], ["end:24", "bid", "licytacja"])

    def test_expired_unknown_or_new_ignored(self):
        self.plan([row()])
        expired = dict(row(10000),end_utc=NOW.isoformat())
        self.assertEqual(self.plan([expired, dict(row(10000),id=22),dict(row(),bid=None)]), [])

    def test_seed_only_previous_seen(self):
        store = Store(":memory:")
        store.db.executescript(bid_alerts.SCHEMA)
        a = dict(auction_id=1,name="EK",level=850,vocation="Elite Knight",world="Alpha",
                 start=NOW.isoformat(),end=row()["end_utc"],bid=9000,bid_type="Minimum Bid",status="current")
        store.save(a)
        store.save_details(1,{})
        store.save(dict(a,auction_id=2))
        store.save_details(2,{})
        bid_alerts.seed_previous(store.db,store,[1])
        self.assertEqual([tuple(r) for r in store.db.execute("SELECT * FROM rank_bid_state")],[(1,9000,"Minimum Bid")])
        events = bid_alerts.merge(store.db,[row(9100),dict(row(9500),id=2)],[],NOW)
        self.assertEqual([e["row"]["id"] for e in events],[1])

if __name__=="__main__":
    unittest.main()
