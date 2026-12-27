import json
import unittest
import requests
from datetime import datetime, timezone

import auction_details
import bazaar_hunter
import monitor
import scoring
import transfer
from client import Blocked
from parser import ParseError
from test_bazaar_hunter import auction

CLOCK = datetime(2026, 12, 26, 12, tzinfo=timezone.utc)
READY = "can be purchased and used immediately"
DELAY = "Regular World Transfer:can be purchased and used after Apr 29 2027, 11:03:29 CEST"
W = scoring.load_weights()


def price(text, **kwargs):
    return transfer.quote("Antica", "Celesta", text, W["costs"], now=CLOCK, **kwargs)


class TransferTests(unittest.TestCase):
    def test_summer_and_winter_preserve_seconds(self):
        self.assertEqual(price(DELAY)["regular_at"], "2027-04-29T09:03:29+00:00")
        self.assertEqual(price("after Jan 3 2027, 11:03:29 CET")["regular_at"], "2027-01-03T10:03:29+00:00")

    def test_date_at_or_before_end(self):
        before = datetime.fromisoformat("2027-04-29T09:03:28+00:00")
        on = datetime.fromisoformat("2027-04-29T09:03:29+00:00")
        self.assertEqual(price(DELAY, end=before)["extra_cost"], 1500)
        self.assertEqual(price(DELAY, end=on)["extra_cost"], 750)
        self.assertEqual(price("after Jan 3 2026, 12:05 CET")["extra_cost"], 750)
        self.assertEqual(price(READY)["extra_cost"], 750)

    def test_blocked_home_and_missing(self):
        self.assertEqual(transfer.quote("Celesta","Celesta",DELAY,W["costs"])["extra_cost"], 0)
        self.assertIsNone(price(READY,allowed=False)["extra_cost"])
        for bad in (None, "regular", "not immediately", "after xyz 31 2027, 13:15 CET"):
            self.assertIsNone(price(bad)["extra_cost"])
        self.assertIsNone(scoring.money(dict(value=15000),10000,None,None,W)["max_bid"])

    def test_end_to_end(self):
        class Model:
            def previous_sales(self, name):
                return []
            def value(self, _):
                return dict(value=16000, low=14000, high=18000, confidence="mocna",
                            reason="", comps=[], asking=None, effects=[])
        worlds = {name:dict(transfer_type="regular", pvp_type="Optional PvP")
                  for name in ("Secura","Celesta")}
        d = dict(world_transfer="can be purchased and used after Apr 29 2099, 11:03:29 CEST",
                 charm_total=10000, boss_points=8000, sword=128)
        row = dict(name="Test", world="Secura", level=812, auction_id=71, details=json.dumps(d),
                   bid=10000,bid_type="Current Bid",end="2099-01-01T10:00:00+00:00")
        r = bazaar_hunter.evaluate(row,worlds,Model(),W,False)
        self.assertEqual((r["total_tc"],r["gap_tc"],r["max_bid"]),(11500,4500,12500))
        self.assertEqual((r["waiting"]["total_tc"],r["waiting"]["max_bid"]),(10750,13250))
        self.assertIn("1500 TC",monitor.transfer_line(r))
        self.assertFalse(monitor.attractive(auction(transfer="?", extra_cost=None),monitor.load_settings()))
        self.assertFalse(monitor.attractive(auction(bid=10000, extra_cost=1500),
                                             dict(monitor.load_settings(),budget_tc=11000)))

    def test_wiki_requires_same_character(self):
        row = dict(auction_id=4,name="Test",world="Secura",level=820)
        src = f"""<main><h1>Test</h1><div class="rounded-top">Test auction #4</div>
            <table><tr><th scope="row">World</th><td>Secura</td></tr>
            <tr><th scope="row">Level</th><td>820</td></tr>
            <tr><th scope="row">Regular world transfer</th><td>{READY}</td></tr></table>
            <div class="rounded-top">Completed quest lines (2)</div>
            <div><span class="entity-chip">Soul War</span></div>
            <div class="rounded-top">Store items (7)</div><div></div></main>"""
        fields = auction_details.parse(src,row)
        self.assertEqual(fields["world_transfer"],READY)
        self.assertNotIn("quest_lines",fields)
        self.assertEqual(fields["sections"]["Store items"], 7)
        for change in (dict(auction_id=5),dict(world="Bona"),dict(name="Other"),dict(level=901)):
            with self.assertRaises(ParseError):
                auction_details.parse(src,{**row,**change})

    def test_cached_and_blocked(self):
        class Block:
            calls = 0
            def get_details(self,row):
                self.calls += 1
                raise Blocked()
        deny = Block()
        cached = dict(world_transfer=READY,details_version=auction_details.VERSION)
        missing = dict(world_transfer=None)
        auction_details.enrich([({},cached),({},missing),({},{})],CLOCK,deny)
        self.assertEqual(deny.calls,1)
        self.assertEqual(cached["world_transfer"],READY)
        self.assertIsNone(missing["world_transfer"])

    def test_new_listings_do_not_prevent_later_lookups(self):
        class Wiki:
            def get_details(self, row):
                if row["auction_id"] == 5:
                    return {"world_transfer": READY}
                resp = requests.Response()
                resp.status_code = 404
                raise requests.HTTPError(response=resp)
        records = [({"auction_id": i}, {}) for i in range(6)]
        auction_details.enrich(records, CLOCK, Wiki())
        self.assertEqual(records[5][1]["world_transfer"], READY)
        self.assertNotIn("world_transfer", records[0][1])
