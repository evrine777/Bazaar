"""Offline diagnostic only. Never feed an experimental price into a bid or alert."""
from datetime import date
from statistics import median


def weight(x, sale, cut):
    age = (date.fromisoformat(cut) - date.fromisoformat(sale["end"])).days
    distance = 0.0
    for field, scale in (("level", 40), (x.get("weapon", "sword"), 2), ("charm", 2500),
                         ("boss", 4000), ("greater_gems", 10)):
        a, b = x.get(field), sale.get(field)
        distance += min(2, abs(a - b) / scale) if a is not None and b is not None else 1
    same = x.get("world") and x["world"] == sale.get("world")
    return (1.35 if same else 1.0) * 0.5 ** (age / 90) / (1 + distance)


def closest(x, comps, cut, count=5):
    ordered = sorted((s for s in comps if s["end"] < cut),
                     key=lambda s: weight(x, s, cut), reverse=True)
    found = {}
    for sale in ordered:
        found.setdefault(sale["name"].casefold(), sale)
        if len(found) == count:
            break
    return list(found.values())


def alternative(x, sales, cut):
    by_name = {}
    for sale in sales:
        name = sale["name"].casefold()
        if sale["end"] >= cut or name == x.get("name", "").casefold():
            continue
        if name not in by_name or sale["end"] > by_name[name]["end"]:
            by_name[name] = sale
    if len(by_name) < 5:
        return None
    ranked = sorted((s["price"], weight(x, s, cut)) for s in by_name.values())
    half = sum(w for _, w in ranked) / 2
    for price, w in ranked:
        half -= w
        if half <= 0:
            return price


def study(sales, index, cut, windows, weapon="sword"):
    """Daily walk forward over the last 90 archive days, same targets for both medians."""
    errors = [[], []]
    eligible = 0
    last = date.fromisoformat(cut)
    for x in sales:
        end = x["end"]
        if not (0 < (last - date.fromisoformat(end)).days <= 90 and 700 <= x["level"] <= 1500
                and (x.get(weapon) or 0) >= 120 and x.get("charm") is not None and x["price"] > 0):
            continue
        x = dict(x, weapon=weapon)
        eligible += 1
        comparisons = index.find(x, end)
        day = date.fromisoformat(end)
        for days in windows:
            rows = [s for s in comparisons if 0 < (day-date.fromisoformat(s["end"])).days <= days]
            if len(rows) < 5:
                continue
            proposed = alternative(x, rows, end)
            if proposed is not None:
                for values, price in zip(errors, (median(s["price"] for s in rows), proposed)):
                    values.append(price / x["price"] - 1)
            break

    def stats(values):
        return {"error": round(median(map(abs, values)), 4), "bias": round(median(values), 4),
                "over": round(sum(e > .15 + 1e-9 for e in values) / len(values), 4)}
    if not errors[0]:
        return None
    return dict(n=len(errors[0]), eligible=eligible, baseline=stats(errors[0]), weighted=stats(errors[1]))
