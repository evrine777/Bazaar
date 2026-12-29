"""One signal policy. The client also rechecks time and its local transfer/budget."""
from datetime import datetime, timedelta

POLICY = {"premium_pct": 15, "scan_minutes": 90, "price_minutes": 240,
          "last_6h_minutes": 90, "last_hour_minutes": 30}


def ceiling(row, budget=None):
    if (row.get("transfer") != "TAK" or row.get("extra_cost") is None
            or row.get("value") is None or row.get("max_bid") is None
            or row.get("transfer_kind") in ("unknown", "blocked")):
        return None
    caps = [row["max_bid"]]
    if row.get("market_bid") is not None:
        caps.append(row["market_bid"])
    if budget is not None:
        caps.append(max(0, budget - row["extra_cost"]))
    return min(caps)


def stale(row, now):
    try:
        remaining = datetime.fromisoformat(row["end_utc"]) - now
        minutes = (POLICY["last_hour_minutes"] if remaining <= timedelta(hours=1)
                   else POLICY["last_6h_minutes"] if remaining <= timedelta(hours=6)
                   else POLICY["price_minutes"])
        age = now - datetime.fromisoformat(row["source_at"])
        return not -timedelta(minutes=10) <= age <= timedelta(minutes=minutes)
    except (ValueError, KeyError, TypeError):
        return True


def caution(row):
    median = (row.get("similar") or {}).get("median")
    if median and row.get("value") and 100 * row["value"] > (100 + POLICY["premium_pct"]) * median:
        return "Wycena ponad 15% powyżej podobnych sprzedaży"
    if row.get("confidence") == "słaba":
        return "Słabe oparcie w danych"
    return None


def signal(row, now, budget=None):
    limit = ceiling(row, budget)
    if row.get("bid") is None or row.get("transfer") != "TAK" or row.get("extra_cost") is None:
        return "unconfirmed"
    if budget is not None and row["bid"] + row["extra_cost"] > budget:
        return "over"
    if stale(row, now):
        return "stale"
    if row["value"] is None:
        return "unvalued"
    if limit is None:
        return "unconfirmed"
    if row["bid"] > limit:
        return "fair" if row["bid"] <= (row.get("market_bid") or 0) else "over"
    if row["bid"] == limit:
        return "boundary"
    return "review" if caution(row) else "worth"
