"""Independent, read-only flip watchlist. No portal valuations or EK settings."""
import gzip
import json
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode

import config
import export
import flip_results
import sales
from client import Blocked
from live_feed import Feed, header, stamp, number, MAX_AGE
from parser import ParseError

CAP = 10_000
WINDOW = 120
MIN_N = 5
VOC = {"Knight": "EK", "Paladin": "RP", "Druid": "ED", "Sorcerer": "MS", "Monk": "EM"}
WEAPONS = ("sword_fighting", "axe_fighting", "club_fighting")
SKILLS = {"RP": ("distance_fighting",), "EK": WEAPONS, "EM": ("fist_fighting",),
          "MS": ("magic_level",), "ED": ("magic_level",)}


def collect(client, max_pages=70, seconds=550):
    """Repeat the boundary level, not an unstable page of equal closing times."""
    items = {}
    until = time.monotonic() + seconds
    top = total = None
    tied_page = 0
    complete = False
    for page in range(max_pages):
        if time.monotonic() >= until:
            break
        args = dict(page_size=50, page=tied_page or 1, max_ask_tc=CAP, sort="level_desc")
        if top is not None:
            args["max_level"] = top
        if tied_page:
            args.update(min_level=top, sort="cheapest")
        data = client.get("/auctions/current?" + urlencode(args))
        rows, n = data["items"], data["total"]
        if not isinstance(rows, list) or type(n) is not int or n < len(rows):
            raise ParseError("Nieznany format listy")
        if total is None:
            total = n
        levels = [int(x["level"]) for x in rows]
        if (top is not None and any(l > top or (tied_page and l != top) for l in levels)
                or levels != sorted(levels, reverse=True)):
            raise ParseError("Nieprawidłowa kolejność poziomów")
        for r in rows:
            items[int(r["auction_id"])] = r
        print(f"Flipy {page+1}: {len(items)}/{total}", flush=True)
        if tied_page:
            if tied_page * 50 < n and rows:
                tied_page += 1
            else:
                tied_page = 0
                top -= 1
        elif len(rows) == n:
            complete = True
            break
        elif not rows:
            break
        elif levels[0] == levels[-1]:
            top = levels[0]
            tied_page = 1
        else:
            top = levels[-1]
        if top < 1:
            complete = True
            break
    if not items:
        raise ParseError("Brak wyników skanu")
    return dict(items=list(items.values()), total=total,
                partial=not complete or len(items) != total,
                at=datetime.now(timezone.utc).isoformat())


def vocation(name):
    return VOC.get((name or "None").split()[-1])


def archived(row, start, now, include_unsold=False):
    # Unknown outcomes are never assumed unsold. An asking price is never a sale.
    sold = row.get("has_been_bidded")
    if sold is not True and not (include_unsold and sold is False):
        return
    if (row["live"] or row["cancelled"] or not row["details"]
            or (row["bid_value"] or 0) < 57 or not row["auction_end"] or not row["scraped_at"]):
        return
    end = stamp(row["auction_end"])
    if not start <= end < now or stamp(row["scraped_at"]) < end:
        return
    voc = vocation(row["vocation"])
    if not voc or not row["world"] or not row["character_name"]:
        return
    d = json.loads(row["details"])
    general = d["general"]
    skills = {k: number(value[0]) for k, value in d["skills"].items() if value}
    main = max(SKILLS[voc], key=lambda k: skills.get(k) or 0)
    if not skills.get(main):
        return
    return (row["character_name"].casefold(), row["world"], voc, row["level"], main,
            skills[main], number(general.get("spent_charm_points")), number(general.get("boss_points")),
            row["bid_value"] if sold else None, end.date().isoformat(), skills.get("magic_level"))


def history(now, cache=Path("model-cache/flip-sales-v2.json.gz")):
    day = now.date().isoformat()
    if cache.exists():
        with gzip.open(cache, "rt") as file:
            saved = json.load(file)
        if saved["day"] == day:
            return saved["sales"]
    import pyarrow.parquet as pq
    folder = Path(config.ARCHIVE_DIR) / "auctions"
    if not folder.exists():
        sales.update_archive()
    start = now - timedelta(days=WINDOW)
    cols = ("auction_id character_name world vocation level auction_end bid_value "
            "has_been_bidded cancelled live details scraped_at").split()
    unique = {}
    for path in sorted(folder.glob("*.parquet")):
        if start.date().isoformat() <= path.stem <= day:
            for row in pq.read_table(path, columns=cols).to_pylist():
                try:
                    record = archived(row, start, now, include_unsold=True)
                except (KeyError, TypeError, ValueError, IndexError, ParseError):
                    continue
                if record:
                    unique[row["auction_id"]] = record
    if not any(rec[8] for rec in unique.values()):
        raise ParseError("Puste archiwum")
    rows = list(unique.values())
    cache.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(cache.with_suffix(".tmp"), "wt", compresslevel=3) as file:
        json.dump({"day": day, "sales": rows}, file, separators=(",", ":"))
    cache.with_suffix(".tmp").replace(cache)
    return rows


def segment(worlds, world):
    w = worlds.get(world)
    if not w or not w.get("pvp_type") or not w.get("battleye_date") or not w.get("transfer_type"):
        return
    return (w["pvp_type"], w["battleye_date"] == "release", w["transfer_type"])


def quartile(prices, q):
    # Interpolate then round down to whole TC.
    i, r = divmod((len(prices) - 1) * q, 4)
    return prices[i] + (prices[min(i+1, len(prices)-1)] - prices[i]) * r // 4


class Comparisons:
    def __init__(self, sales_rows, worlds):
        self.groups = defaultdict(list)
        self.worlds = worlds
        self.last = max((s[9] for s in sales_rows if s[8] is not None), default=None)
        self.sales_count = sum(s[8] is not None for s in sales_rows)
        for s in sales_rows:
            group = segment(worlds, s[1])
            if group:
                self.groups[s[2], s[4], group].append(s)

    def estimate(self, it, voc, skill, value):
        world, level = it["world"], it["level"]
        group = segment(self.worlds, world)
        if not group or not value or skill not in SKILLS[voc]:
            return {"n": 0}
        name = it["character_name"].casefold()
        cp, bp, ml = map(lambda k: number(it.get(k)), ("charm_points", "boss_points", "magic_level"))
        nearby = []
        sold = unsold = 0
        region = self.worlds[world].get("location")
        for (char, server, _, lvl, _, sk, spent, boss, price, date, magic) in self.groups[voc, skill, group]:
            if abs(lvl - level)*100 > 12*level or abs(sk-value) > 4 or char == name:
                continue
            if price is None:
                unsold += 1
                continue
            sold += 1
            cost = abs(lvl - level)*10/level + abs(sk-value)*0.28
            if cp is not None and spent is not None:
                cost += min(2, abs(cp-spent)/2400)
            if bp is not None and boss is not None:
                cost += min(1, abs(bp-boss)/4000)
            if voc in ("RP", "EM") and ml is not None and magic is not None:
                cost += min(1, abs(ml-magic)/5)
            if region != self.worlds[server].get("location"):
                cost += .55
            elif server != world:
                cost += .12
            nearby.append((cost, date, char, price))
        # Prefer recent observations in ties. Count each character only once.
        prices = {}
        nearby.sort(key=lambda x: x[1], reverse=True)
        for _, _, char, price in sorted(nearby, key=lambda x: x[0]):
            prices.setdefault(char, price)
            if len(prices) == 30:
                break
        ordered = sorted(prices.values())
        result = {"n": len(ordered), "sales_n": sold, "unsold_n": unsold}
        if len(ordered) >= MIN_N:
            result.update(low=quartile(ordered, 1), mid=quartile(ordered, 2), high=quartile(ordered, 3),
                          peak=ordered[-1])
        return result


def build(market, sold, worlds):
    now = stamp(market["at"])
    index = Comparisons(sold, worlds)
    rows, skipped = [], 0
    for it in market["items"]:
        try:
            a = header(it)
            has_bid = a["bid_type"] == "Current Bid"
            voc = vocation(a["vocation"])
            if (not voc or it["status"] != "active" or stamp(a["end"]) <= now
                    or a["bid"] + int(has_bid) > CAP):
                continue
            seen = stamp(it["last_scraped_at"])
            if not -timedelta(minutes=5) <= now - seen <= MAX_AGE:
                skipped += 1
                continue
            k, val = it.get("primary_skill"), number(it.get("primary_skill_level"))
            if voc in ("ED", "MS") and number(it.get("magic_level")):
                k, val = "magic_level", it["magic_level"]
            if k not in SKILLS[voc]:
                k, val = "", None
            stats = index.estimate(it, voc, k, val)
            rows.append(dict(id=a["auction_id"], name=a["name"], voc=voc, world=a["world"],
                             level=a["level"], skill=k.split("_")[0], value=val, bid=a["bid"],
                             has_bid=has_bid, end=a["end"], seen=seen.isoformat(timespec="seconds"),
                             bp=number(it.get("boss_points")), spent=number(it.get("charm_points")),
                             **stats))
        except (ParseError, TypeError, KeyError, ValueError):
            skipped += 1
    if not rows:
        raise ParseError("Brak bieżących aukcji")
    rows.sort(key=lambda r: (r["end"], r["id"]))
    return dict(schema=1, at=market["at"], partial=market["partial"] or skipped > 0,
                reported=market["total"], scanned=len(market["items"]), skipped=skipped,
                last_sale=index.last, history=index.sales_count, rows=rows)


def publish(store, state, pause_hours):
    now = datetime.now(timezone.utc)
    until = state.get("flip_pause")
    if until and stamp(until) > now:
        return
    try:
        client = Feed()
        market = collect(client)
    except Blocked:
        state.set("flip_pause", (datetime.now(timezone.utc) + timedelta(hours=pause_hours)).isoformat())
        raise
    if len(market["items"]) < .9 * market["total"]:
        raise ParseError("Za duże braki w odczycie")
    data = build(market, history(now), store.worlds())
    try:
        flip_results.update(store.db, data, client)
    except Blocked:
        state.set("flip_pause", (datetime.now(timezone.utc) + timedelta(hours=pause_hours)).isoformat())
        print("::warning::Przerwa w odczycie wyników flipów po odmowie dostępu")
    except Exception as exc:
        print(f"::warning::Historia flipów bez aktualizacji ({type(exc).__name__})")
    export.write(data, "flips.json")
    print(f"Flipy: {len(data['rows'])} aukcji, {sum('mid' in r for r in data['rows'])} wycen.")
