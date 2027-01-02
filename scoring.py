"""Koszty, maksymalna oferta, różnica do wartości i ocena 0-100 (wagi z weights.json)."""

import json
import math
import os

from transfer import quote

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "weights.json")


def load_weights(path=PATH):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def clip(value):
    return min(max(value, 0.0), 1.0)


def transfer_cost(world, target, transfer_text, costs, *, end=None, now=None):
    info = quote(world, target, transfer_text, costs, end=end, now=now)
    return info["extra_cost"], info["cost_note"]


def key_quests(quest_lines, hidden, wanted):
    """Brakujące i niewiadome. Strona pokazuje listę alfabetycznie i czasem ją ucina."""
    if quest_lines is None:
        return [], list(wanted)
    shown = [q.lower() for q in quest_lines]
    missing, unknown = [], []
    for quest in wanted:
        if quest.lower() in shown:
            continue
        sure = not hidden or (shown and quest.lower() < shown[-1])
        (missing if sure else unknown).append(quest)
    return missing, unknown


def money(valuation, bid, extra, can_transfer, w, market=None):
    """Różnica do wartości, maksymalna oferta i próg opłacalnej odsprzedaży."""
    out = {"gap_tc": None, "gap_pct": None, "max_bid": None, "market_bid": None,
           "resale_breakeven": None}
    if valuation["value"] is None:
        return out
    costs = w["costs"]
    if bid is not None and extra is not None and can_transfer is not False:
        total = bid + extra
        out["gap_tc"] = round(valuation["value"] - total)
        out["gap_pct"] = round(100 * (valuation["value"] - total) / total, 1)
    out["resale_breakeven"] = math.floor(
        valuation["value"] * (1 - costs["resale_commission"]) - costs["resale_fee"])
    if can_transfer is True and extra is not None:
        margin = w["safety_margin"][valuation["confidence"]]
        out["max_bid"] = max(0, math.floor(valuation["low"] * (1 - margin) - extra))
        # Cena rynkowa: niższa z modelu i mediany podobnych. Test 27.12.2026 (n=723): przepłaca
        # o ponad 15% w 13% przypadków, sam model w 20%, same podobne w 31%.
        typical = valuation["value"] if market is None else min(market, valuation["value"])
        out["market_bid"] = max(0, math.floor(typical - extra))
    return out


def time_factor(hours, rule):
    """Bid na dni przed końcem jeszcze urośnie, więc różnica cen liczy się słabiej."""
    if hours <= rule["full_until_hours"]:
        return 1.0
    span = rule["min_from_hours"] - rule["full_until_hours"]
    return 1 - (1 - rule["min_factor"]) * clip((hours - rule["full_until_hours"]) / span)


def curve(value, points):
    """Punkty [wartość, ocena 0-1] łączone liniowo; poza zakresem stały koniec."""
    if value <= points[0][0]:
        return points[0][1]
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        if value <= x1:
            return y0 + (y1 - y0) * (value - x0) / (x1 - x0)
    return points[-1][1]


def score(x, valuation, gap_pct, can_transfer, w, hours=0, at_home=False):
    """(punkty 0-100, składowe w punktach, % wag z danymi)."""
    t = w["targets"]
    parts = {}
    if gap_pct is not None:
        raw = (gap_pct / 100 - t["gap_zero"]) / (t["gap_full"] - t["gap_zero"])
        parts["price_gap"] = (clip(raw) * w["confidence_factor"][valuation["confidence"]]
                              * time_factor(hours, w["time_discount"]))
    # The existing sword target/weight is the common weapon curve. Count it once.
    weapon = x.get("weapon", "sword")
    if x.get(weapon) is not None:
        parts["sword"] = curve(x[weapon], t["sword"])
    for key in ("level", "charm", "boss"):
        if x.get(key) is not None:
            parts[key] = curve(x[key], t[key])
    if x.get("free_quests") is not None:  # ile z Soul War i Primal Ordeal czeka na zrobienie
        parts["free_quests"] = x["free_quests"] / 2
    if x.get("quests") is not None:
        parts["quests"] = x["quests"] / t["quests_full"]
    if x.get("greater_gems") is not None:
        parts["gems"] = x["greater_gems"] / t["greater_gems_full"]
    if x.get("mastery") is not None:
        parts["mastery"] = x["mastery"] / t["mastery_full"]
    shelf = [clip(x[key] / t[key + "_full"]) for key in ("outfits", "mounts", "store")
             if x.get(key) is not None]
    if shelf:
        parts["collections"] = sum(shelf) / len(shelf)
    if at_home:
        parts["transfer"] = 1.0
    elif can_transfer is not None:
        parts["transfer"] = t["other_world"] if can_transfer else 0.0

    weights = w["score_weights"]
    total = sum(weights.values())
    points = {k: 100 * weights[k] * clip(v) / total for k, v in parts.items() if k in weights}
    result = sum(points.values())
    if can_transfer is False:
        result = min(result, w["max_score_without_transfer"])
    coverage = 100 * sum(weights[k] for k in points) / total
    if weapon == "axe" and "sword" in points:
        points["axe"] = points.pop("sword")
    return round(result, 1), {k: round(v, 1) for k, v in points.items()}, round(coverage)
