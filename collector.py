"""Ceny wszystkich Elite Knightów od 700 levelu: materiał do przyszłej, lepszej wyceny.

Publiczne archiwum sprzedaży bywa spóźnione, więc zbieramy wyniki sami, także dla
postaci spoza Twoich kryteriów. Ten zbiór nie trafia do rankingu, alertów ani
(na razie) do modelu. Zapytań jest mało: jedna strona listy na przebieg i najwyżej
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

SCHEMA = """
CREATE TABLE IF NOT EXISTS market(
  auction_id INTEGER PRIMARY KEY, name TEXT, level INTEGER, world TEXT, end TEXT,
  details TEXT, added_at TEXT, status TEXT, price INTEGER, checked_at TEXT);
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


def collect_new(store, client, now, wiki):
    known = {r[0] for r in store.db.execute("SELECT auction_id FROM market")}
    data = client.get(f"/auctions/current?page_size=50&page=1&min_level={MIN_LEVEL}"
                      "&sort=ending_soon")
    items = data.get("items")
    if not isinstance(items, list):
        raise ParseError("Brak listy aukcji")
    ours = {r["auction_id"]: r for r in store.rows("details IS NOT NULL")}
    tried = dict(store.db.execute("SELECT auction_id, tried_at FROM market_tries").fetchall())
    fetched = errors = 0
    # Nieudane próby idą na koniec, żeby nie zajmowały co przebieg całego limitu.
    for item in sorted(items, key=lambda i: tried.get(i.get("auction_id"), "")):
        try:
            aid = int(item["auction_id"])
            end = live_feed.stamp(item["ends_at"])
            if (aid in known or item["status"] != "active" or not now < end <= now + HORIZON
                    or item["vocation"] not in ("Elite Knight", "Knight")
                    or int(item["level"]) < MIN_LEVEL):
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
        except ERRORS as exc:
            errors += 1
            print(f"Zbiór cen: pomijam aukcję ({type(exc).__name__})")
            if errors >= MAX_ERRORS:
                break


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
        " MIN(added_at) FROM market").fetchone()
    return {"sold": row[0], "waiting": row[1], "since": row[2]}
