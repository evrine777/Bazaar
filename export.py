"""data.json dla dashboardu: wyłącznie to, co zebrał skaner, i transakcje z archiwum."""

import datetime as dt
import json
import os
from statistics import median, quantiles

import collector
import config
import exiva
import features
import scoring

PATH = "data.json"
SCHEMA = 1
SALE_FIELDS = ("name", "end", "level", "sword", "axe", "charm", "boss", "price")
SKILL_BANDS = [("do 114", 0, 114), ("115-119", 115, 119), ("120-122", 120, 122),
               ("123-124", 123, 124), ("125-127", 125, 127), ("128+", 128, 999)]


def trim(sale):
    return {k: sale.get(k) for k in (*SALE_FIELDS, "world", "greater_gems")}


def bid_history(store, auction_id):
    return [{"t": h["seen_at"], "bid": h["bid"], "type": h["bid_type"]}
            for h in store.history(auction_id)]


def auction(store, row):
    """row: wynik bazaar_hunter.evaluate."""
    stored = store.rows("auction_id=?", (row["id"],))[0]
    d = json.loads(stored["details"])
    x = features.from_scan(row["level"], row["world"], d)
    out = {k: v for k, v in row.items() if k not in ("comps", "history", "exiva")}
    out.update(source_at=d.get("source_at"), vocation=stored["vocation"], first_seen=stored["first_seen"],
               magic=x["magic"], shielding=x["shielding"], gems=x["gems"],
               proficiencies=x["proficiencies"], animus=x["animus"], mounts=x["mounts"],
               outfits=x["outfits"], achievements=x["achievements"],
               wiki_at=d.get("wiki_at"), charm_free=d.get("charm_available"),
               charm_spent=d.get("charm_spent"), charm_list=d.get("charms"),
               charm_expansion=d.get("charm_expansion"), prey_slots=d.get("prey_slots"),
               prey_wildcards=d.get("prey_wildcards"), promotion=d.get("bonus_promotion_points"),
               quest_lines=d.get("quest_lines"), weapon_list=d.get("proficiencies"),
               gem_list=d.get("gems"),
               comps=[trim(s) for s in row["comps"]],
               previous_sales=[trim(s) for s in row["history"]],
               exiva=row["exiva"], exiva_quote=d.get("exiva_quote") or {},
               bid_history=bid_history(store, row["id"]))
    return out


def closed(store, watch, now=None):
    """Include expired listings without treating the last bid as a sale."""
    out = []
    cutoff = (now or dt.datetime.now(dt.timezone.utc)).isoformat()
    for r in store.rows("details IS NOT NULL AND (final=1 OR end<=?) ORDER BY end DESC LIMIT 200",
                        (cutoff,)):
        d = json.loads(r["details"])
        pending = not r["final"]
        item = {"id": r["auction_id"], "name": r["name"], "level": r["level"],
                "world": r["world"], "sword": d.get("sword"), "axe": d.get("axe"),
                "weapon": d.get("weapon", "sword"), "charm": d.get("charm_total"),
                "bid": None if pending else r["bid"], "bid_type": r["bid_type"],
                "status": "pending" if pending else r["status"],
                "end": r["end"],
                "sold": not pending and r["bid_type"] == "Winning Bid" and r["status"] != "cancelled"}
        if r["auction_id"] in watch:
            item["bid_history"] = bid_history(store, r["auction_id"])
        out.append(item)
    return out


def accuracy(store):
    """Nasza wycena sprzed końca obok faktycznego wyniku (sold=False: nikt nie kupił)."""
    out = []
    for r in store.accuracy():
        item = dict(r)
        item["sold"] = item.pop("bid_type") == "Winning Bid"
        details = json.loads(item.pop("details", None) or "{}")
        item.update(sword=details.get("sword"), axe=details.get("axe"), weapon=details.get("weapon", "sword"))
        gems = details.get("gems")
        item["greater_gems"] = None if gems is None else sum(
            g["gem"].startswith("Greater") for g in gems)
        out.append(item)
    return out


def stats(prices):
    if len(prices) >= 2:
        q1, mid, q3 = quantiles(prices, n=4, method="inclusive")
    else:
        q1 = mid = q3 = prices[0]
    return {"n": len(prices), "q1": round(q1), "median": round(mid), "q3": round(q3)}


def months(sales, minimum=5):
    grouped = {}
    for s in sales:
        grouped.setdefault(s["end"][:7], []).append(s["price"])
    return [{"month": m, **stats(p)} for m, p in sorted(grouped.items()) if len(p) >= minimum]


def market(valuator, level_from, level_to, today, weapon="sword"):
    """Ceny transakcyjne i (osobno) żądane ceny niesprzedanych, w przedziałach po 100 level."""
    since = (today - dt.timedelta(days=90)).isoformat()
    first = max(level_from, 300) // 100 * 100
    last = min(max(level_to - 1, first), first + 900) // 100 * 100
    bands = []
    for low in range(first, last + 1, 100):
        inside = lambda s: low <= s["level"] < low + 100
        sold = [s for s in valuator.sales if inside(s)]
        unsold = [s for s in valuator.unsold if inside(s)]
        recent = [s for s in sold if s["end"] >= since and s.get(weapon) is not None]
        by_skill = []
        for label, a, b in SKILL_BANDS:
            prices = [s["price"] for s in recent if a <= s.get(weapon) <= b]
            if len(prices) >= 3:
                by_skill.append({"label": label, **stats(prices)})
        strong = [s for s in sold if s.get(weapon) is not None and s.get(weapon) >= 123]
        bands.append({
            "label": f"{low}-{low + 99}",
            "series": {"all": months(sold), weapon + "123": months(strong)},
            "asking": {"all": months(unsold),
                       weapon + "123": months([s for s in unsold
                                           if s.get(weapon) is not None and s.get(weapon) >= 123])},
            "by_" + weapon: by_skill,
            "recent": [trim(s) for s in sorted(recent, key=lambda s: s["end"], reverse=True)
                       if s.get(weapon) >= 123][:40],
            "exiva": exiva.reference(low, fetch=False)})
    return {"archive_until": valuator.last, "transactions": len(valuator.sales),
            "comparison_test": getattr(valuator, "axe_test" if weapon == "axe" else "comparison_test", None),
            "correction": round(valuator.factor, 3),
            "segment_correction": round(valuator.axe_segment if weapon == "axe" else valuator.segment, 3), "bands": bands}


def build(store, state, rows, valuator, fresh, now, axe_rows=None):
    weights = scoring.load_weights()
    watch = set()
    axe_rows = axe_rows or []
    active = {r["id"] for r in rows + axe_rows}
    return {
        "schema": SCHEMA,
        "generated_at": now.isoformat(timespec="seconds"),
        "repository": os.environ.get("GITHUB_REPOSITORY"),
        "status": {"fresh": fresh, "last_ok": state.get("last_ok"),
                   "blocked_until": state.get("blocked_until"),
                   "valuation": valuator is not None},
        "criteria": {"target_world": config.TARGET_WORLD, "level_from": config.LEVEL_FROM,
                     "level_to": config.LEVEL_TO, "min_sword": config.MIN_SWORD,
                     "min_axe": config.MIN_AXE, "weapon": config.WEAPON,
                     "budget_tc": None, "watch_ids": []},
        "costs": weights["costs"], "safety_margin": weights["safety_margin"],
        "score_weights": weights["score_weights"],
        "auctions": [auction(store, r) for r in rows],
        # Keep the original Sword fields readable for older Home Screen installs.
        "axe_auctions": [auction(store, r) for r in axe_rows],
        "axe_market": None if valuator is None else market(
            valuator, config.LEVEL_FROM, config.LEVEL_TO, now.date(), "axe"),
        "closed": [item for item in closed(store, watch, now) if item["id"] not in active],
        "accuracy": accuracy(store),
        "collected": collector.summary(store),
        "market": None if valuator is None else market(
            valuator, config.LEVEL_FROM, config.LEVEL_TO, now.date()),
    }


def write(data, path=PATH):
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False,
                  default=float)
    os.replace(path + ".tmp", path)


def failed_attempt(state, now, path=PATH):
    """Update status only. Keep auction, model and successful-scan timestamps intact."""
    try:
        with open(path, encoding="utf-8") as file:
            snapshot = json.load(file)
    except (FileNotFoundError, ValueError):
        return False
    if (not isinstance(snapshot, dict) or snapshot.get("schema") != SCHEMA
            or not isinstance(snapshot.get("status"), dict) or not snapshot["status"].get("last_ok")):
        return False
    snapshot["status"].update(fresh=False, attempt_at=now.isoformat(),
                              blocked_until=state.get("blocked_until"), failures=state.get("fails", 0))
    write(snapshot, path)
    return True
