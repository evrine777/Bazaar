import sqlite3
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock

import flip_results as fr
from client import Blocked


class ResultsTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(fr.SCHEMA)
        self.end = datetime(2026, 12, 29, 11, tzinfo=timezone.utc)
        self.now = self.end + timedelta(minutes=10)
        self.row = dict(id=45, name="Dawn", voc="RP", world="A", level=510, bid=4000,
                        has_bid=True, end=self.end.isoformat(), n=10, low=4400, mid=5000, high=6000,
                        seen=(self.end - timedelta(hours=2)).isoformat())

    def save(self, minutes=20, **updates):
        fr.remember(self.db, dict(at=(self.end-timedelta(minutes=minutes)).isoformat(),
                                   rows=[dict(self.row, **updates)]))

    def result(self, days=0):
        return fr.report(self.db, self.now + timedelta(days=days))["rows"][0]

    def test_preclose_only(self):
        self.save()
        self.save(5, mid=5300)
        self.save(0, mid=5900)
        self.save(-5, mid=7000)
        self.save(3, mid=9600, world="B")
        self.save(30, mid=4500)
        self.save(2, n=0, mid=None)
        self.assertEqual(self.result()["mid"], 5300)
        self.assertEqual(self.result()["result"], "pending")
        self.assertEqual(self.result(4)["result"], "unknown")
        self.assertFalse(fr.report(self.db, self.now + timedelta(days=15))["rows"])

    def test_sold_above_cap_and_no_rewriting(self):
        self.save()
        feed = Mock()
        feed.get.return_value = {"auction":dict(auction_id=45, status="finished", winning_bid_tc=12400)}
        fr.resolve(self.db, feed, self.now)
        self.save(5, mid=18000)
        fr.resolve(self.db, feed, self.now)
        feed.get.assert_called_once_with("/auctions/45")
        self.assertEqual(self.result()["mid"], 5000)
        self.assertEqual(self.result()["final"], 12400)
        self.assertEqual(self.result()["source"], "exiva")

    def test_no_guessing_from_current_or_opening_bid(self):
        win = dict(auction_id=45, status="finished", winning_bid_tc=7000)
        for change in (dict(auction_id=44),dict(world="B"),dict(character_name="Wrong"),
                       dict(status="active"),dict(winning_bid_tc=None,current_bid_tc=4100),
                       dict(winning_bid_tc=100),dict(status="unsold",winning_bid_tc=None)):
            self.assertEqual(fr.verified(self.row, dict(win, **change)), (None, None))
        self.assertEqual(fr.verified(self.row, dict(win, owner_cancelled=True)), ("cancelled", None))
        self.assertEqual(fr.verified(dict(self.row, has_bid=False),
                                     dict(auction_id=45, status="unsold",minimum_bid_tc=4000)), ("unsold", None))

    def test_parquet_identity_and_collection_time(self):
        it = dict(auction_id=45, live=False, cancelled=False, has_been_bidded=True,
                  auction_end=self.row["end"], scraped_at=self.now.isoformat(), bid_value=6888)
        self.assertEqual(fr.verified(self.row,it,True), ("sold",6888))
        for kw in (dict(live=True),dict(has_been_bidded=None),dict(scraped_at=self.row["seen"])):
            self.assertEqual(fr.verified(self.row,dict(it, **kw),True), (None,None))

    def test_failures_are_bounded(self):
        for i in range(25):
            self.save(id=i+1)
        feed = Mock()
        feed.get.side_effect = Blocked()
        with self.assertRaises(Blocked):
            fr.resolve(self.db, feed, self.now)
        self.assertEqual(feed.get.call_count,1)
        feed.reset_mock()
        feed.get.side_effect = KeyError()
        fr.resolve(self.db,feed,self.now)
        self.assertEqual(feed.get.call_count,3)
        self.assertIsNone(self.result()["final"])

    def test_retry_later(self):
        self.save()
        feed=Mock()
        feed.get.side_effect = [{"auction":{"auction_id":45,"status":"active"}},
                                {"auction":{"auction_id":45,"status":"finished","winning_bid_tc":7800}}]
        fr.resolve(self.db,feed,self.now)
        fr.resolve(self.db,feed,self.now)
        self.assertEqual(feed.get.call_count,1)
        fr.resolve(self.db,feed,self.now+timedelta(hours=1))
        self.assertEqual(self.result()["final"],7800)
