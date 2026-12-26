"""Koszty, maksymalna oferta, różnica do wartości i ocena 0-100 (wagi z weights.json)."""

import json
import math
import os

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "weights.json")


def load_weights(path=PATH):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def clip(value):
    return min(max(value, 0.0), 1.0)


def transfer_cost(world, target, transfer_text, costs):
    """(koszt w TC albo None, opis)."""
    if world == target:
        return 0, "bez transferu"
    if transfer_text is None:
        return costs["transfer"], f"transfer {costs['transfer']} TC (termin nieznany)"
    if "immediately" in transfer_text.lower():
        return costs["transfer"], f"transfer {costs['transfer']} TC"
    return costs["express_transfer"], (
        f"express {costs['express_transfer']} TC albo czekanie i {costs['transfer']} TC "
        f"({transfer_text})")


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


def money(valuation, bid, extra, can_transfer, w):
    """Różnica do wartości, maksymalna oferta i próg opłacalnej odsprzedaży."""
    out = {"gap_tc": None, "gap_pct": None, "max_bid": None, "resale_breakeven": None}
    if valuation["value"] is None:
        return out
    costs = w["costs"]
    if bid is not None:
        total = bid + extra
        out["gap_tc"] = round(valuation["value"] - total)
        out["gap_pct"] = round(100 * (valuation["value"] - total) / total, 1)
    out["resale_breakeven"] = math.floor(
        valuation["value"] * (1 - costs["resale_commission"]) - costs["resale_fee"])
    if can_transfer is not False:
        margin = w["safety_margin"][valuation["confidence"]]
        out["max_bid"] = max(0, math.floor(valuation["low"] * (1 - margin) - extra))
    return out


def time_factor(hours, rule):
    """Bid na dni przed końcem jeszcze urośnie, więc różnica cen liczy się słabiej."""
    if hours <= rule["full_until_hours"]:
        return 1.0
    span = rule["min_from_hours"] - rule["full_until_hours"]
    return 1 - (1 - rule["min_factor"]) * clip((hours - rule["full_until_hours"]) / span)


def score(x, free_charm, valuation, gap_pct, can_transfer, w, hours=0):
    """(punkty 0-100, składowe w punktach, % wag z danymi)."""
    t = w["targets"]
    parts = {}
    if gap_pct is not None:
        raw = (gap_pct / 100 - t["gap_zero"]) / (t["gap_full"] - t["gap_zero"])
        parts["price_gap"] = (clip(raw) * w["confidence_factor"][valuation["confidence"]]
                              * time_factor(hours, w["time_discount"]))
    if x.get("sword") is not None:
        parts["sword"] = (x["sword"] - t["sword_zero"]) / (t["sword_full"] - t["sword_zero"])
    if x.get("charm") is not None:
        parts["charm"] = x["charm"] / t["charm_full"]
    if x.get("boss") is not None:
        parts["boss"] = x["boss"] / t["boss_full"]
    low, high = t["level"]
    parts["level"] = 1 - max(low - x["level"], x["level"] - high, 0) / 150
    if x.get("greater_gems") is not None:
        parts["gems"] = x["greater_gems"] / t["greater_gems_full"]
    if x.get("mastery") is not None:
        parts["mastery"] = x["mastery"] / t["mastery_full"]
    if x.get("quests") is not None and free_charm is not None:
        parts["potential"] = (0.6 * clip(1 - x["quests"] / t["quests_full"])
                              + 0.4 * clip(free_charm / t["free_charm_full"]))
    if can_transfer is not None:
        parts["transfer"] = float(can_transfer)

    weights = w["score_weights"]
    total = sum(weights.values())
    points = {k: 100 * weights[k] * clip(v) / total for k, v in parts.items() if k in weights}
    result = sum(points.values())
    if can_transfer is False:
        result = min(result, w["max_score_without_transfer"])
    coverage = 100 * sum(weights[k] for k in points) / total
    return round(result, 1), {k: round(v, 1) for k, v in points.items()}, round(coverage)
