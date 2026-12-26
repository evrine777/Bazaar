import unittest
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import Mock, patch

import portal_quotes as q


def card(aid, text):
    return f"""<article><a href="https://www.tibia.com/charactertrade/?subtopic=currentcharactertrades&amp;page=details&amp;auctionid={aid}">Go to character page</a>
      <span>Minimum Bid</span><strong>10,000</strong>
      <span>Estimated price:</span>{text}<strong>124</strong><span>sword</span></article>"""


class PortalTest(unittest.TestCase):
    def test_locked(self):
        quote = q.exiva_quote(dict(locked=True, chave="cadastro", faixa_de_tc=6000,
            faixa_ate_tc=30000, predicted_fair_tc=12345, ask_tc=10000, classification="arbitrage"))
        self.assertEqual(quote, dict(low=6000, high=30000, access="account", label="arbitrage"))

    def test_unlocked(self):
        self.assertEqual(q.exiva_quote(dict(locked=False, predicted_fair_tc=19940,
            predicted_floor_tc=18500, predicted_ceiling_tc=23600,
            valued_at="2026-12-26T14:00:00Z")), dict(tc=19940, low=18500, high=23600,
            at="2026-12-26T14:00:00+00:00"))

    def test_missing_is_not_zero_or_midpoint(self):
        self.assertEqual(q.exiva_quote(dict(locked=False, predicted_fair_tc=True,
            ask_tc=13245, classification={}, valued_at="y", predicted_floor_tc=8000,
            predicted_ceiling_tc=3500)), {})
        self.assertEqual(q.exiva_quote(dict(locked=True, chave="pago")), {"access":"plan"})

    def test_visible_price_only(self):
        html = (card(11, "<span>exclusive for</span><strong>Exevo Pro 🚀</strong>") +
                card(12, "<img alt='Tibia Coin'><strong>12,103</strong>") +
                card(13, "???") + card(14, "12.5 k") + card(15, "0") +
                card(16, "5,000").replace("www.tibia.com", "example.com") +
                '<button aria-label="Go to next page" disabled></button>')
        self.assertEqual(q.exevo_cards(html), ({11: {"access":"pro"}, 12: {"tc":12103}}, False))

    @patch("portal_quotes.time.sleep")
    def test_only_selected_ids_and_pages(self, sleep):
        pages = ["User-agent: *\nAllow: /", card(1, "2,135") + card(3, "390") +
                 '<button aria-label="Go to next page"></button>', card(2, "1,002")]
        get = Mock(side_effect=[SimpleNamespace(status_code=200, text=s) for s in pages])
        result = q.fetch_exevo({1, 2}, get)
        self.assertEqual({i:v["tc"] for i,v in result.items()}, {1:2135, 2:1002})
        self.assertEqual(get.call_count, 3)

    def test_denial_stops_and_timeout_is_optional(self):
        for status, body in [(403, ""), (200, "User-agent: *\nDisallow: /")]:
            get = Mock(return_value=SimpleNamespace(status_code=status, text=body))
            self.assertEqual(q.fetch_exevo({11}, get), {})
            get.assert_called_once()
        data = {"auctions":[{"id":11, "max_bid":12300, "value":15300, "score":85}]}
        initial = deepcopy(data)
        q.add_exevo(data, Mock(side_effect=TimeoutError()))
        self.assertEqual(data, initial)
        q.add_exevo(data, lambda ids: {11: {"tc":99999}})
        self.assertEqual(data["auctions"][0].pop("exevo_quote")["tc"], 99999)
        self.assertEqual(data, initial)
