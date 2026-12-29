"""Testy offline: python -m unittest -v

Próbki HTML są syntetyczne (naśladują układ tibia.com). Aby dodatkowo sprawdzić parser
na zapisanych prawdziwych stronach, ustaw FIXTURES=/ścieżka/do/katalogu z plikami.
"""

import datetime as dt
import glob
import json
import os
import random
import sqlite3
import subprocess
import tempfile
import unittest

import analysis
import client
import export
import exiva
import features
import monitor
import parser
import scoring
import state
from store import Store

try:
    import pyarrow as pa
    import pyarrow.parquet as pq

    import sales
    import valuation
except ImportError:  # bez bibliotek wyceny testy wyceny są pomijane
    pa = valuation = None

HEADER = """<div class="Auction"><div class="AuctionHeader">
<div class="AuctionCharacterName"><a href="?page=details&amp;auctionid=42">Test Knight</a></div>
Level: 850 | Vocation: Elite Knight | Male | World: <a>Alpha</a></div>
<div class="ShortAuctionDataLabel">Auction Start:</div>
<div class="ShortAuctionDataValue">Dec 20 2026, 10:00 CET</div>
<div class="ShortAuctionDataLabel">Auction End:</div>
<div class="ShortAuctionDataValue">Aug 17 2027, 21:30 CEST</div>
<div class="ShortAuctionDataLabel">Current Bid:</div>
<div class="ShortAuctionDataValue"><b>12,500</b></div></div>"""


def block(title, body):
    return (f'<div class="CharacterDetailsBlock"><div class="CaptionContainer">'
            f'<div class="Text">{title}</div></div>{body}</div>')


def table(rows, head=""):
    h = f'<tr class="LabelH">{head}</tr>' if head else ""
    return f'<table class="TableContent">{h}{rows}</table>'


def kv(k, v):
    return f'<tr><td><span>{k}:</span><div>{v}</div></td></tr>'


DETAILS = HEADER + block("General", table(
    kv("Available Charm Points", "663") + kv("Spent Charm Points", "9,720")
    + kv("Boss Points", "7,585")
    + kv("Regular World Transfer", "can be purchased and used immediately"))
    + table("<tr><td>Sword Fighting</td><td>126</td><td>10.00 %</td></tr>")
) + block("Charms", table(
    "<tr><td>360 <img/></td><td>Major</td><td>Curse</td><td>1</td></tr>",
    "<td>Costs</td><td>Type</td><td>Charm Name</td><td>Grade</td>")
) + block("Revealed Gems", table(
    '<tr><td><div class="Gem" title="Greater Guardian Gem"></div></td>'
    "<td><span>+2% Fire<br/>+1% Ice</span></td></tr>", "<td>Gem</td><td>Mod 1</td>")
) + block("Proficiencies", table(
    '<tr><td>sword</td><td>7/7</td><td>100</td><td><img src="x/icon_yes.png"/></td></tr>'
    '<tr class="IndicateMoreEntries"><td>(1 more entry)</td></tr>',
    "<td>Weapon</td><td>Level</td><td>Total Progress</td><td>Mastery</td>"))


class ParserTests(unittest.TestCase):
    def test_details(self):
        h, d = parser.parse_details(DETAILS)
        self.assertEqual((h["level"], h["bid"], h["world"]), (850, 12500, "Alpha"))
        self.assertEqual(h["start"], "2026-12-20T09:00:00+00:00")
        self.assertEqual(h["end"], "2027-08-17T19:30:00+00:00")
        self.assertEqual((d["sword"], d["charm_total"], d["boss_points"]), (126, 10383, 7585))
        self.assertEqual(d["charms"][0]["name"], "Curse")
        self.assertEqual(d["gems"][0]["mods"], ["+2% Fire; +1% Ice"])
        self.assertEqual(len(d["proficiencies"]), 1)
        self.assertTrue(d["proficiencies"][0]["mastery"])

    def test_missing_is_none_not_zero(self):
        _, d = parser.parse_details(HEADER + block("General", table(kv("Mana", "1"))))
        self.assertIsNone(d["charm_total"])
        self.assertIsNone(d["boss_points"])
        self.assertIsNone(d["gems"])
        self.assertIn("sword", d["missing"])

    def test_list(self):
        rows, pages, total = parser.parse_list(f"<b>Results: 1</b>{HEADER}<a href='?currentpage=3'>")
        self.assertEqual((rows[0]["auction_id"], pages, total), (42, 3, 1))

    def test_error_page_is_not_empty_list(self):
        with self.assertRaises(parser.ParseError):
            parser.parse_list("<h1>Maintenance</h1>")


class AnalysisTests(unittest.TestCase):
    W = {"T": {"pvp_type": "Optional PvP", "battleye_date": "release", "transfer_type": "regular"},
         "Green": {"pvp_type": "Open PvP", "battleye_date": "release"},
         "Yellow": {"pvp_type": "Optional PvP", "battleye_date": "2017-08-29"},
         "Lock": {"pvp_type": "Optional PvP", "battleye_date": "release",
                  "transfer_type": "locked"}}

    def check(self, source):
        return analysis.transfer_check(source, "T", self.W, "can be purchased and used immediately")

    def test_transfer(self):
        self.assertTrue(self.check("Green")[0])
        self.assertFalse(self.check("Yellow")[0])
        self.assertFalse(self.check("Lock")[0])
        self.assertIsNone(self.check("Unknown")[0])

    def test_missing_data_lowers_coverage(self):
        points, parts, coverage = scoring.score(
            {"level": 850}, {}, None, None, scoring.load_weights())
        self.assertEqual((points, list(parts), coverage), (7.1, ["level"], 8))


class TruncationTests(unittest.TestCase):
    def test_hidden_entries_are_counted(self):
        _, d = parser.parse_details(DETAILS)
        self.assertEqual(d["hidden"]["proficiencies"], 1)
        x = features.from_scan(850, "Alpha", d)
        self.assertEqual((x["proficiencies"], x["gems"], x["greater_gems"]), (2, 1, 1))
        self.assertIsNone(x["quests"])  # brak sekcji to nie zero

    def test_key_quests_from_cut_list(self):
        missing, unknown = scoring.key_quests(["Alpha", "Grave Danger"], 3,
                                              ["Ferumbras", "Grave Danger", "Soul War"])
        self.assertEqual((missing, unknown), (["Ferumbras"], ["Soul War"]))


class MoneyTests(unittest.TestCase):
    W = scoring.load_weights()
    V = {"value": 20000, "low": 16000, "confidence": "średnia"}  # przykładowa wycena

    def test_transfer_cost_and_max_bid(self):
        extra, _ = scoring.transfer_cost("Antica", "Celesta",
                                         "can be purchased and used immediately", self.W["costs"])
        self.assertEqual(extra, 750)
        m = scoring.money(self.V, 10000, extra, True, self.W)
        self.assertEqual((m["gap_tc"], m["gap_pct"], m["max_bid"]), (9250, 86.0, 14450))
        self.assertEqual(m["resale_breakeven"], 17550)

    def test_no_valuation_no_numbers(self):
        m = scoring.money({"value": None}, 10000, 0, True, self.W)
        self.assertEqual(set(m.values()), {None})

    def test_weights_and_time_change_score(self):
        x = {"level": 850, "sword": 130}
        score = lambda w, hours: scoring.score(x, self.V, 50.0, True, w, hours)[0]
        heavier = json.loads(json.dumps(self.W))
        heavier["score_weights"]["sword"] = 60
        self.assertNotEqual(score(self.W, 1), score(heavier, 1))
        self.assertGreater(score(self.W, 1), score(self.W, 200))


class CriteriaTests(unittest.TestCase):
    W = scoring.load_weights()

    def points(self, part, **x):
        return scoring.score({"level": 850, **x}, {}, None, x.pop("can", True), self.W,
                             at_home=x.pop("home", False))[1].get(part)

    def test_sword_124_is_much_better_than_120(self):
        s = [self.points("sword", sword=v) for v in (115, 120, 124, 130, 140)]
        self.assertEqual(s, sorted(s))
        self.assertEqual(s[0], 0)
        self.assertGreater(s[2], 0.8 * s[3])
        self.assertEqual(s[3], s[4])

    def test_higher_level_is_never_worse(self):
        t = self.W["targets"]["level"]
        values = [scoring.curve(v, t) for v in range(500, 1500, 50)]
        self.assertEqual(values, sorted(values))

    def test_unfinished_quests_raise_the_score(self):
        self.assertEqual([self.points("free_quests", free_quests=n) for n in (0, 1, 2)], [0, 4.5, 9])
        self.assertIsNone(self.points("free_quests", free_quests=None))

    def test_target_world_beats_another_world(self):
        home = scoring.score({"level": 850}, {}, None, True, self.W, at_home=True)[1]["transfer"]
        away = scoring.score({"level": 850}, {}, None, True, self.W)[1]["transfer"]
        self.assertGreater(home, away)


class StoreTests(unittest.TestCase):
    def test_store_counts_come_from_the_auction_page(self):
        import features
        scan = features.from_scan(800, "A", {"sections": {"Store items": 12, "Store mounts": 2}})
        self.assertEqual([scan[k] for k in features.STORE], [12, 0, 2])
        self.assertEqual([features.from_scan(800, "A", {})[k] for k in features.STORE], [None] * 3)


class MarketPriceTests(unittest.TestCase):
    def test_recent_sales_first_then_longer_window(self):
        import valuation
        v = object.__new__(valuation.Valuator)
        v.cut = "2026-12-18"
        fresh = [{"end": "2026-12-01", "price": p} for p in (10, 11, 12, 13, 14)]
        old = [{"end": "2026-08-01", "price": 30}] * 9
        self.assertEqual(v.market(fresh + old), {"n": 5, "median": 12, "days": 45})
        self.assertEqual(v.market(fresh[:4] + old)["days"], 180)
        self.assertIsNone(v.market(fresh[:4]))

    def test_market_bid_subtracts_transfer(self):
        w = scoring.load_weights()
        value = {"value": 20000, "low": 17000, "confidence": "mocna"}
        self.assertEqual(scoring.money(value, 9000, 750, True, w, 15000)["market_bid"], 14250)
        self.assertEqual(scoring.money(value, 9000, 750, True, w, 25000)["market_bid"], 19250)
        self.assertEqual(scoring.money(value, 9000, 750, True, w)["market_bid"], 19250)
        self.assertIsNone(scoring.money(value, 9000, None, True, w, 15000)["market_bid"])


class OwnSalesTests(unittest.TestCase):
    """Wycena uczy się też z wyników aukcji zapisanych przez skaner."""

    def test_only_complete_new_sales_are_added(self):
        import sales
        full = {"sword": 123, "charm_total": 9000, "boss_points": 4000,
                "gems": [{"gem": "Greater Guardian Gem", "mods": []}, {"gem": "Lesser Guardian Gem", "mods": []}]}
        def row(aid, **kw):
            base = dict(auction_id=aid, name=f"K{aid}", level=800, world="Antica", end="2026-12-28T09:00:00+00:00",
                        bid=15000, details=json.dumps(full))
            return {**base, **kw}

        class Fake:
            def rows(self, where):
                assert "Winning Bid" in where and "final=1" in where
                return [row(1), row(2), row(3, details=json.dumps({"sword": 123})), row(4, bid=None)]

        out = sales.own(Fake(), known={2})
        self.assertEqual([s["id"] for s in out], [1])
        self.assertEqual((out[0]["price"], out[0]["end"], out[0]["greater_gems"]), (15000, "2026-12-28", 1))


class ModelDateTests(unittest.TestCase):
    def test_estimates_use_the_newest_price_level(self):
        import datetime as dt
        import valuation
        import features
        start = dt.date(2026, 1, 1)
        sales = []
        for i in range(400):
            s = dict.fromkeys(features.FEATURES, 1)
            day = start + dt.timedelta(days=i % 200)
            s.update(level=800, world="A", end=day.isoformat(), price=10000 if i % 200 < 100 else 20000)
            sales.append(s)
        estimate = valuation.Model(sales).predict([sales[0]])[0]  # stara postać, dzisiejsze ceny
        self.assertGreater(estimate, 16000)  # średnia obu modeli, bez dnia byłoby ~14 tys.


class ExivaTests(unittest.TestCase):
    def test_parse(self):
        html = ("<table><tr><td>level 800–899</td><td>17,000 TC</td>"
                "<td>11,000 – 29,000</td><td>2,878</td></tr></table>")
        self.assertEqual(exiva.parse(html, 800), (17000, 2878))
        self.assertIsNone(exiva.parse("<p>inna strona</p>", 800))


def fake_sale(i, rng):
    level, sword = rng.randint(750, 950), rng.randint(118, 130)
    day = dt.date(2026, 12, 1) - dt.timedelta(days=rng.randint(0, 270))
    item = {k: 1 for k in features.FEATURES}
    item.update(level=level, sword=sword, charm=rng.randint(8000, 11000),
                boss=rng.randint(4000, 8000), world="Alpha", id=i, name=f"K{i}",
                end=day.isoformat(),
                price=round(level * 15 + (sword - 118) * 600 + rng.gauss(0, 800)))
    return item


@unittest.skipIf(valuation is None, "brak numpy/scikit-learn/pyarrow")
class ValuationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        rng = random.Random(1)
        data = sorted((fake_sale(i, rng) for i in range(2500)), key=lambda s: s["end"])
        cls.v = valuation.Valuator(data, today="2026-12-02")
        cls.typical = dict(data[0], level=850, sword=124, charm=9500, boss=6000)

    def test_structure_adds_up_and_market(self):
        out = self.v.value(self.typical)
        s = out["structure"]
        total = s["baseline"] + sum(step["delta"] for step in s["steps"])
        self.assertAlmostEqual(total, s["final"], delta=len(s["steps"]))
        self.assertAlmostEqual(s["final"], out["value"], delta=10)
        market = export.market(self.v, 700, 1000, dt.date(2026, 12, 2))
        self.assertEqual([b["label"] for b in market["bands"]], ["700-799", "800-899", "900-999"])
        self.assertTrue(market["bands"][1]["series"]["all"])

    def test_value_close_to_rule(self):
        out = self.v.value(self.typical)
        self.assertAlmostEqual(out["value"], 850 * 15 + 6 * 600, delta=1500)
        self.assertLess(out["low"], out["value"])
        self.assertGreater(out["high"], out["value"])

    def test_segment_correction(self):
        sale = {"level": 850, "sword": 124, "price": 9000}
        recent = [{"cut": "2026-11-01", "sale": sale, "estimate": 10000}] * 100
        old = [{"cut": "2026-09-01", "sale": sale, "estimate": 5000}] * 500
        other = [{"cut": "2026-10-01", "sale": dict(sale, sword=100), "estimate": 1}] * 500
        self.assertAlmostEqual(valuation.segment_factor(old + other + recent), 0.9)
        self.assertEqual(valuation.segment_factor(recent[:99]), 1.0)
        self.assertTrue(valuation.in_segment(sale))
        self.assertFalse(valuation.in_segment(dict(sale, sword=114)))
        self.assertFalse(valuation.in_segment(dict(sale, level=1200)))

    def test_value_on_another_world(self):
        out = self.v.value(self.typical)
        same = self.v.on_world(self.typical, "Alpha", out)
        self.assertEqual(same["value"], out["value"])
        self.assertIsNone(self.v.on_world(self.typical, "Nieznany", out))
        self.assertIsNone(self.v.on_world(self.typical, "Alpha", dict(out, value=None)))

    def test_refuses_without_data(self):
        for change in ({"boss": None}, {"sword": 40}, {"level": 2000}):
            out = self.v.value(dict(self.typical, **change))
            self.assertIsNone(out["value"], change)
            self.assertTrue(out["reason"])


@unittest.skipIf(valuation is None, "brak numpy/scikit-learn/pyarrow")
class SalesTests(unittest.TestCase):
    def test_asking_prices_are_not_transactions(self):
        details = json.dumps({"skills": {"sword_fighting": [124, 0]}, "general": {}})
        base = {"vocation": "Elite Knight", "level": 850, "world": "Alpha",
                "auction_end": "2026-01-02T10:00:00+00:00", "bid_value": 9000,
                "has_been_bidded": True, "cancelled": False, "live": False,
                "quest_keys": [], "details": details,
                "scraped_at": "2026-01-03T10:00:00+00:00"}
        rows = [dict(base, auction_id=1, character_name="Sold"),
                dict(base, auction_id=2, character_name="Unsold", has_been_bidded=False),
                dict(base, auction_id=3, character_name="Running", live=True),
                dict(base, auction_id=4, character_name="Cancelled", cancelled=True)]
        with tempfile.TemporaryDirectory() as tmp:
            os.mkdir(os.path.join(tmp, "auctions"))
            pq.write_table(pa.Table.from_pylist(rows), os.path.join(tmp, "auctions", "a.parquet"))
            sold, unsold = sales.load(tmp)
        self.assertEqual(([s["name"] for s in sold], [s["name"] for s in unsold]),
                         (["Sold"], ["Unsold"]))


class StoreTests(unittest.TestCase):
    def test_history_only_on_change(self):
        store = Store(":memory:")
        a, _ = parser.parse_details(DETAILS)
        a["auction_id"] = 42
        self.assertTrue(store.save(a))
        self.assertFalse(store.save(a))
        a["bid"] = 13000
        self.assertTrue(store.save(a))
        self.assertEqual([h["bid"] for h in store.history(42)], [12500, 13000])


class ClientTests(unittest.TestCase):
    def fake(self, status, headers=None):
        c = client.Client()
        response = type("R", (), {"status_code": status, "headers": headers or {}, "text": ""})()
        c.session.get = lambda *a, **k: response
        client.config.DELAY_SECONDS = 0
        return c

    def test_403_stops(self):
        with self.assertRaises(client.Blocked):
            self.fake(403).page("https://www.tibia.com/x")

    def test_robots_disallow(self):
        c = self.fake(200)
        c.session.get = lambda *a, **k: type("R", (), {
            "status_code": 200, "headers": {}, "text": "User-agent: *\nDisallow: /"})()
        with self.assertRaises(client.Blocked):
            c.page("https://www.tibia.com/charactertrade/")


NOW = dt.datetime(2027, 1, 1, 12, tzinfo=dt.timezone.utc)


def auction(hours=72, bid=9000, **change):
    row = {"id": 1, "name": "Test", "level": 850, "world": "Alpha", "sword": 125, "charm": 9000,
           "boss": 7000, "greater_gems": 1, "mastery": 1, "score": 60, "transfer": "TAK",
           "bid": bid, "bid_type": "Current Bid", "value": 15000, "value_low": 12000,
           "value_high": 17000, "max_bid": 11000, "confidence": "średnia", "reason": "",
           "end_utc": (NOW + dt.timedelta(hours=hours)).isoformat()}
    row.update(change)
    return row


class FakeDiscord:
    def __init__(self, works=True):
        self.works, self.messages = works, []

    def send(self, content=None, embeds=None):
        if self.works:
            self.messages.append((content, embeds or []))
        return self.works


class AlertTests(unittest.TestCase):
    S = monitor.load_settings()

    def setUp(self):
        self.state = monitor.State(Store(":memory:"))

    def cycle(self, rows, now=NOW, works=True):
        discord = FakeDiscord(works)
        events = monitor.plan(rows, self.state.sent(), self.S, now)
        monitor.deliver(discord, self.state, events, now)
        return [e["type"] for e in events]

    def test_each_alert_once(self):
        self.assertEqual(self.cycle([auction()]), ["new"])
        self.assertEqual(self.cycle([auction()]), [])
        self.assertEqual(self.cycle([auction(bid=9500)]), ["bid"])
        self.assertEqual(self.cycle([auction(bid=9500)]), [])
        self.assertEqual(self.cycle([auction(hours=20, bid=9500)]), ["ending"])
        self.assertEqual(self.cycle([auction(hours=20, bid=9500)]), [])
        self.assertEqual(self.cycle([auction(hours=1, bid=9500)]), ["ending"])
        self.assertEqual(self.cycle([auction(hours=1, bid=9500)]), [])

    def test_first_bid_equal_to_minimum_is_a_change(self):
        self.cycle([auction(bid_type="Minimum Bid")])
        self.assertEqual(self.cycle([auction()]), ["bid"])

    def test_above_max_then_silence(self):
        self.cycle([auction()])
        self.assertEqual(self.cycle([auction(bid=11500)]), ["above"])
        self.assertEqual(self.cycle([auction(hours=1, bid=13000)]), [])

    def test_failed_delivery_is_retried(self):
        self.assertEqual(self.cycle([auction()], works=False), ["new"])
        self.assertEqual(self.cycle([auction()]), ["new"])

    def test_unvalued_alert_does_not_claim_a_bargain(self):
        row = auction(value=None, max_bid=None, bid=300000, reason="brak porównań")
        settings = dict(self.S, include_unvalued=True, unvalued_min_score=45)
        event, = monitor.plan([row], {}, settings, NOW)
        self.assertIn("brak wyceny", monitor.embed(event)["title"])
        self.assertNotIn("atrakcyjna", monitor.embed(event)["title"])
        self.assertEqual(monitor.plan([row], {}, dict(settings, include_unvalued=False), NOW), [])

    def test_pending_sale_does_not_display_last_bid_as_final(self):
        store = Store(":memory:")
        row, details = parser.parse_details(DETAILS)
        row.update(auction_id=51, end=NOW.isoformat(), bid=17000, bid_type="Current Bid")
        store.save(row)
        store.save_details(51, details)
        self.assertFalse(export.closed(store, set(), NOW - dt.timedelta(minutes=1)))
        pending, = export.closed(store, set(), NOW)
        self.assertEqual((pending["status"], pending["sold"], pending["bid"]), ("pending", False, None))
        store.save(dict(row, status="finished", bid=17001, bid_type="Winning Bid"))
        store.mark_final(51)
        finished, = export.closed(store, set(), NOW)
        self.assertEqual((finished["sold"], finished["bid"]), (True, 17001))

    def test_late_discovery_sends_one_message(self):
        self.assertEqual(self.cycle([auction(hours=1)]), ["new"])
        self.assertEqual(self.cycle([auction(hours=0.5)]), [])

    def test_not_attractive(self):
        rows = [auction(transfer="NIE"), auction(id=2, bid=12000), auction(id=3, score=10),
                auction(id=4, hours=-1)]
        self.assertEqual(self.cycle(rows), [])

    def test_budget_and_watch_list(self):
        over = dict(self.S, budget_tc=9500, watch_ids=[])
        self.assertEqual(monitor.plan([auction(extra_cost=750)], {}, over, NOW), [])
        self.assertEqual(len(monitor.plan([auction(extra_cost=0)], {}, over, NOW)), 1)
        watching = dict(over, watch_ids=[1])
        events = monitor.plan([auction(extra_cost=750, transfer="NIE")], {}, watching, NOW)
        self.assertEqual([e["type"] for e in events], ["watch"])
        sent = {1: {"new": 9000, "bid": 11500, "licytacja": 11500, "above": 11500}}
        events = monitor.plan([auction(bid=12000)], sent, watching, NOW)
        self.assertEqual([e["type"] for e in events], ["bid"])

    def test_dashboard_export_from_scanner_data(self):
        store = Store(":memory:")
        header, details = parser.parse_details(DETAILS)
        header["auction_id"] = 42
        store.save(header)
        store.save_details(42, details)
        rows = [monitor.bazaar_hunter.evaluate(
            store.rows()[0], {}, None, scoring.load_weights(), online=False)]
        data = export.build(store, monitor.State(store), rows, None, True, NOW)
        json.dumps(data, allow_nan=False)
        item = data["auctions"][0]
        self.assertEqual((item["name"], item["value"], data["market"]), ("Test Knight", None, None))
        self.assertEqual([h["bid"] for h in item["bid_history"]], [12500])

    def test_estimate_kept_until_result(self):
        store = Store(":memory:")
        header, details = parser.parse_details(DETAILS)
        header["auction_id"] = 42
        store.save(header)
        store.save_details(42, details)
        end = dt.datetime.fromisoformat(header["end"])
        row = {"id": 42, "end_utc": header["end"], "value": 20000, "value_low": 17000,
               "value_high": 23000, "confidence": "mocna", "similar": {"n": 5, "median": 18000}}
        before = end - dt.timedelta(hours=2)
        store.save_prediction(row, before)
        store.save_prediction(dict(row, value=19000), before + dt.timedelta(hours=1))
        store.save_prediction(dict(row, value=1), end)          # po końcu nic nie nadpisuje
        store.save_prediction(dict(row, value=None), before)    # brak wyceny też nie
        self.assertEqual(export.accuracy(store), [])
        store.save(dict(header, status="finished", bid=16000, bid_type="Winning Bid"))
        store.mark_final(42)
        item, = export.accuracy(store)
        self.assertEqual((item["value"], item["price"], item["sold"], item["similar_median"]),
                         (19000, 16000, True, 18000))

    def test_limit_uses_lower_of_two_worlds(self):
        store = Store(":memory:")
        header, details = parser.parse_details(DETAILS)
        header["auction_id"] = 42
        store.save(header)
        store.save_details(42, details)

        class Fixed:
            def __init__(self, moved):
                self.moved = moved

            def value(self, x):
                return {"value": 30000, "low": 28000, "high": 32000, "confidence": "mocna",
                        "reason": "", "comps": [], "asking": None, "effects": [], "structure": None}

            def on_world(self, x, world, v):
                return {"value": self.moved, "low": self.moved - 2000, "high": self.moved + 2000}

            def previous_sales(self, name):
                return []

        worlds = {w: {"pvp_type": "Open PvP", "battleye_date": "release",
                      "transfer_type": "regular"} for w in ("Alpha", "Celesta")}

        def limit(moved):
            row = monitor.bazaar_hunter.evaluate(
                store.rows()[0], worlds, Fixed(moved), scoring.load_weights(), online=False)
            self.assertEqual((row["value"], row["value_target"]), (30000, moved))
            self.assertEqual(row["transfer"], "TAK")
            return row["max_bid"] + row["extra_cost"]

        self.assertEqual(limit(20000), 18000)   # niższa wartość na Celeście wyznacza limit
        self.assertEqual(limit(40000), 28000)   # wyższa nie podnosi limitu

    def test_blocked_pauses_scan_and_warns_once(self):
        calls = []

        def blocked(store):
            calls.append(1)
            raise client.Blocked("HTTP 403")

        original, monitor.bazaar_hunter.scan = monitor.bazaar_hunter.scan, blocked
        write, monitor.export.write = monitor.export.write, lambda data: None
        try:
            store, discord = Store(":memory:"), FakeDiscord()
            settings = dict(self.S, heartbeat=False)
            monitor.run(store, discord, settings, now=NOW, online=False)
            monitor.run(store, discord, settings, now=NOW + dt.timedelta(minutes=30), online=False)
        finally:
            monitor.bazaar_hunter.scan, monitor.export.write = original, write
        self.assertEqual((len(calls), len(discord.messages)), (1, 1))

    def test_webhook_url_never_printed(self):
        class Boom:
            def post(self, url, **kwargs):
                raise monitor.requests.ConnectionError(url)

        import contextlib
        import io
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertFalse(monitor.Discord("https://x/SECRET", Boom()).send("a"))
        self.assertNotIn("SECRET", out.getvalue())


class StatePersistenceTests(unittest.TestCase):
    def test_round_trip_through_git(self):
        def run(*args, cwd):
            return subprocess.run(args, cwd=cwd, check=True, capture_output=True, text=True).stdout

        old = os.getcwd()
        with tempfile.TemporaryDirectory() as tmp:
            remote = os.path.join(tmp, "remote.git")
            run("git", "init", "-q", "--bare", remote, cwd=tmp)
            try:
                for i in range(3):  # każde uruchomienie to świeża kopia, jak w Actions
                    work = os.path.join(tmp, f"run{i}")
                    run("git", "clone", "-q", remote, work, cwd=tmp)
                    os.chdir(work)
                    state.restore("bazaar.db")
                    with sqlite3.connect("bazaar.db") as db:
                        db.execute("CREATE TABLE IF NOT EXISTS t(x)")
                        self.assertEqual(db.execute("SELECT count(*) FROM t").fetchone()[0], i)
                        db.execute("INSERT INTO t VALUES(?)", (i,))
                    if i < 2:  # ostatni przebieg bez eksportu zachowuje poprzedni
                        with open("data.json", "w") as f:
                            f.write(str(i))
                    state.save("bazaar.db")
                    os.chdir(old)
                commits = run("git", "rev-list", "--count", "bazaar-data", cwd=remote)
                self.assertEqual(commits.strip(), "1")
                files = run("git", "ls-tree", "--name-only", "bazaar-data", cwd=remote).split()
                self.assertEqual(files, ["backup.db.gz", "bazaar.db.gz", "data.json"])
                self.assertEqual(run("git", "show", "bazaar-data:data.json", cwd=remote), "1")
            finally:
                os.chdir(old)


@unittest.skipUnless(os.environ.get("FIXTURES"), "brak FIXTURES")
class RealPageTests(unittest.TestCase):
    def test_saved_pages(self):
        for path in glob.glob(os.path.join(os.environ["FIXTURES"], "*")):
            with open(path, encoding="utf-8") as f:
                html = f.read()
            with self.subTest(os.path.basename(path)):
                if 'class="CharacterDetailsBlock' in html and 'class="Auction"' in html:
                    h, d = parser.parse_details(html)
                    print(f"\n{os.path.basename(path)}: {h['vocation']} {h['level']} {h['world']} "
                          f"sword={d['sword']} charm={d['charm_total']} boss={d['boss_points']} "
                          + " ".join(f"{k}={None if d[k] is None else len(d[k])}" for k in
                                     ("charms", "gems", "fragments", "proficiencies", "quest_lines")))
                elif "Results:" in html:
                    rows, pages, total = parser.parse_list(html)
                    print(f"\n{os.path.basename(path)}: {len(rows)} aukcji, {pages} stron, {total}")


if __name__ == "__main__":
    unittest.main()
