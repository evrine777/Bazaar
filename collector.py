"""Ceny Elite Knightów od 700 levelu: materiał do przyszłej, lepszej wyceny.

Publiczne archiwum sprzedaży bywa spóźnione, więc zbieramy wyniki sami, także dla
postaci spoza Twoich kryteriów. Ten zbiór nie trafia do rankingu, alertów ani
(na razie) do modelu. Zapytań jest mało: paginacja do końca okna 72 h i najwyżej
kilka opisów i wyników.
"""

import json
from datetime import datetime, timedelta

import requests

import auction_details
import live_feed
from parser import ParseError

MIN_LEVEL = 700
HORIZON = timedelta(days=3)   # bierzemy aukcje kończące się w tym czasie
NEW_PER_RUN = 8
RESULTS_PER_RUN = 8
GIVE_UP = timedelta(days=7)   # tyle czekamy na wynik
MAX_ERRORS = 3
PAGE_LIMIT = 8
PAGE_SIZE = 50

SCHEMA = """
CREATE TABLE IF NOT EXISTS market(
  auction_id INTEGER PRIMARY KEY, name TEXT, level INTEGER, world TEXT, end TEXT,
  details TEXT, added_at TEXT, status TEXT, price INTEGER, checked_at TEXT);
CREATE TABLE IF NOT EXISTS market_scan(
  id INTEGER PRIMARY KEY, seen_at TEXT, pages INTEGER, partial INTEGER, candidates INTEGER,
  pending_details INTEGER);
CREATE TABLE IF NOT EXISTS market_tries(auction_id INTEGER PRIMARY KEY, tried_at TEXT);
"""
ERRORS = (requests.RequestException, KeyError, TypeError, ValueError, AttributeError, ParseError)


def add(store, header, details, now):
    keep = {k: v for k, v in details.items() if k not in ("charms", "exiva_quote")}
    with store.db:
        store.db.execute(
            "INSERT OR IGNORE INTO market(auction_id,name,level,world,end,details,added_at) "
            "VALUES(?,?,?,?,?,?,?)",
            (header["auction_id"], header["name"], header["level"], header["world"],
             header["end"], json.dumps(keep), now.isoformat(timespec="seconds")))


def nearby(client, now):
    """Deduplicate overlapping pages. Keep partial results, never bypass a block."""
    seen, candidates = set(), {}
    partial = False
    for page in range(1, PAGE_LIMIT + 1):
        try:
            data = client.get(f"/auctions/current?page_size={PAGE_SIZE}&page={page}"
                              f"&min_level={MIN_LEVEL}&sort=ending_soon")
            items, total = data.get("items"), data.get("total")
            if not isinstance(items, list):
                raise ParseError("Brak listy aukcji")
        except ERRORS:
            if page == 1:
                raise
            return list(candidates.values()), page - 1, True
        prior = len(seen)
        beyond = False
        for item in items:
            try:
                aid = int(item["auction_id"])
                if aid in seen:
                    partial = True
                    continue
                seen.add(aid)
                end = live_feed.stamp(item["ends_at"])
                if end > now + HORIZON:
                    beyond = True
                elif (now < end and item["status"] == "active"
                      and item["vocation"] in ("Elite Knight", "Knight")
                      and int(item["level"]) >= MIN_LEVEL):
                    candidates[aid] = item
            except ERRORS:
                partial = True
        if beyond or (type(total) is int and len(seen) >= total):
            break
        if not items or len(seen) == prior:
            partial |= bool(items) or (type(total) is int and len(seen) < total)
            break
        if type(total) is not int and len(items) < PAGE_SIZE:
            break
    else:
        partial = True
    return list(candidates.values()), page, partial


def collect_new(store, client, now, wiki):
    known = {r[0] for r in store.db.execute("SELECT auction_id FROM market")}
    items, pages, partial = nearby(client, now)
    ours = {r["auction_id"]: r for r in store.rows("details IS NOT NULL")}
    tried = dict(store.db.execute("SELECT auction_id, tried_at FROM market_tries").fetchall())
    fetched = errors = 0
    # Nieudane próby idą na koniec, żeby nie zajmowały co przebieg całego limitu.
    for item in sorted(items, key=lambda i: tried.get(i.get("auction_id"), "")):
        try:
            aid = int(item["auction_id"])
            if aid in known:
                continue
            header = live_feed.header(item)
            # Postacie z Twojego skanu mamy już opisane: bez dodatkowych zapytań.
            row = ours.get(aid)
            d = json.loads(row["details"]) if row else {}
            if d.get("details_version") != auction_details.VERSION:
                if fetched >= NEW_PER_RUN:
                    continue
                fetched += 1
                with store.db:
                    store.db.execute("INSERT OR REPLACE INTO market_tries VALUES(?,?)",
                                     (aid, now.isoformat(timespec="seconds")))
                d = live_feed.details(item, client.get(f"/auctions/{aid}"))
                auction_details.enrich([(header, d)], now, wiki)
                # Bez opisu (gemy, questy, store) spróbujemy w następnym przebiegu.
                if d.get("details_version") != auction_details.VERSION:
                    continue
            add(store, header, d, now)
            known.add(aid)
        except ERRORS as exc:
            errors += 1
            print(f"Zbiór cen: pomijam aukcję ({type(exc).__name__})")
            if errors >= MAX_ERRORS:
                break

    pending = sum(int(item["auction_id"]) not in known for item in items)
    with store.db:
        store.db.execute("INSERT OR REPLACE INTO market_scan VALUES (1,?,?,?,?,?)",
                         (now.isoformat(timespec="seconds"), pages, int(partial), len(items), pending))
    print(f"Zbiór EK: {pages} str., {len(items)} w oknie 72 h, braki opisów: {pending}, częściowy: {partial}")


def collect_results(store, client, now):
    due = store.db.execute(
        "SELECT auction_id, end FROM market WHERE status IS NULL AND end<=? "
        "ORDER BY COALESCE(checked_at,''), end LIMIT ?",
        (now.isoformat(), RESULTS_PER_RUN)).fetchall()
    errors = 0
    for aid, end in due:
        status = price = None
        try:
            a = client.get(f"/auctions/{aid}")["auction"]
            if a["auction_id"] == aid:
                status, price = live_feed.outcome(a)
        except ERRORS as exc:
            errors += 1
            print(f"Zbiór cen: brak wyniku {aid} ({type(exc).__name__})")
        if status is None and now - datetime.fromisoformat(end) > GIVE_UP:
            status = "unknown"
        with store.db:
            store.db.execute("UPDATE market SET status=?, price=?, checked_at=? WHERE auction_id=?",
                             (status, price, now.isoformat(timespec="seconds"), aid))
        if errors >= MAX_ERRORS:
            break


def collect(store, now, client=None, wiki=None):
    """Odmowa dostępu (Blocked) idzie wyżej, żeby skaner zrobił przerwę."""
    store.db.executescript(SCHEMA)
    client = client or live_feed.Feed()
    collect_results(store, client, now)
    collect_new(store, client, now, wiki)
    found = summary(store)
    print(f"Zbiór cen EK {MIN_LEVEL}+: sprzedanych {found['sold']}, czeka na wynik {found['waiting']}")


def summary(store):
    store.db.executescript(SCHEMA)
    row = store.db.execute(
        "SELECT COUNT(CASE WHEN status='sold' THEN 1 END), COUNT(CASE WHEN status IS NULL THEN 1 END),"
        " MIN(added_at), COUNT(CASE WHEN status='unsold' THEN 1 END),"
        " COUNT(CASE WHEN status='unknown' THEN 1 END), COUNT(CASE WHEN status='cancelled' THEN 1 END)"
        " FROM market").fetchone()
    scan = store.db.execute("SELECT * FROM market_scan WHERE id=1").fetchone()
    return dict(sold=row[0], waiting=row[1], since=row[2], unsold=row[3],
                unknown=row[4], cancelled=row[5], scan=dict(scan) if scan else None)
