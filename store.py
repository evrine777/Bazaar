"""SQLite: aukcje, historia bidów, szczegóły."""

import json
import sqlite3
from datetime import datetime, timezone

SCHEMA = """
CREATE TABLE IF NOT EXISTS auctions(
  auction_id INTEGER PRIMARY KEY, name TEXT, level INTEGER, vocation TEXT, world TEXT,
  start TEXT, end TEXT, bid INTEGER, bid_type TEXT, status TEXT,
  first_seen TEXT, last_seen TEXT, final INTEGER DEFAULT 0,
  details TEXT, details_at TEXT);
CREATE TABLE IF NOT EXISTS history(
  id INTEGER PRIMARY KEY, auction_id INTEGER, seen_at TEXT,
  bid INTEGER, bid_type TEXT, end TEXT, status TEXT);
CREATE INDEX IF NOT EXISTS history_auction ON history(auction_id);
CREATE TABLE IF NOT EXISTS worlds(name TEXT PRIMARY KEY, data TEXT, fetched_at TEXT);
CREATE TABLE IF NOT EXISTS predictions(
  auction_id INTEGER PRIMARY KEY, seen_at TEXT, end TEXT, value INTEGER, low INTEGER,
  high INTEGER, confidence TEXT, similar_median INTEGER, similar_n INTEGER);
"""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)

    def save(self, a):
        """Zapisuje aukcję; wiersz historii tylko gdy coś się zmieniło."""
        old = self.db.execute("SELECT * FROM auctions WHERE auction_id=?",
                              (a["auction_id"],)).fetchone()
        stamp = now()
        keys = ("bid", "bid_type", "end", "status")
        changed = old is None or any(old[k] != a[k] for k in keys)
        with self.db:
            self.db.execute(
                """INSERT INTO auctions(auction_id,name,level,vocation,world,start,end,bid,
                     bid_type,status,first_seen,last_seen)
                   VALUES(:auction_id,:name,:level,:vocation,:world,:start,:end,:bid,
                     :bid_type,:status,:stamp,:stamp)
                   ON CONFLICT(auction_id) DO UPDATE SET level=excluded.level,
                     start=COALESCE(excluded.start,start), end=excluded.end, bid=excluded.bid,
                     bid_type=excluded.bid_type, status=excluded.status,
                     last_seen=excluded.last_seen""",
                {**a, "stamp": stamp})
            if changed:
                self.db.execute(
                    "INSERT INTO history(auction_id,seen_at,bid,bid_type,end,status) "
                    "VALUES(?,?,?,?,?,?)",
                    (a["auction_id"], stamp, a["bid"], a["bid_type"], a["end"], a["status"]))
        return changed

    def save_details(self, auction_id, details):
        with self.db:
            self.db.execute("UPDATE auctions SET details=?, details_at=? WHERE auction_id=?",
                            (json.dumps(details), now(), auction_id))

    def mark_final(self, auction_id):
        with self.db:
            self.db.execute("UPDATE auctions SET final=1 WHERE auction_id=?", (auction_id,))

    def rows(self, where="1", args=()):
        return self.db.execute(f"SELECT * FROM auctions WHERE {where}", args).fetchall()

    def history(self, auction_id):
        return self.db.execute("SELECT * FROM history WHERE auction_id=? ORDER BY id",
                               (auction_id,)).fetchall()

    def save_prediction(self, r, seen_at):
        """Ostatnia wycena sprzed końca aukcji, do porównania z ceną sprzedaży."""
        if r["value"] is None or datetime.fromisoformat(r["end_utc"]) <= seen_at:
            return
        similar = r.get("similar") or {}
        with self.db:
            self.db.execute(
                "INSERT OR REPLACE INTO predictions VALUES(?,?,?,?,?,?,?,?,?)",
                (r["id"], seen_at.isoformat(timespec="seconds"), r["end_utc"], r["value"],
                 r["value_low"], r["value_high"], r["confidence"],
                 similar.get("median"), similar.get("n")))

    def accuracy(self):
        """Zakończone aukcje z zapamiętaną wcześniej wyceną. Anulowane pomijamy."""
        return self.db.execute(
            """SELECT a.auction_id AS id, a.name, a.level, a.end, a.bid AS price,
                      a.bid_type, p.seen_at, p.value, p.low, p.high, p.confidence,
                      p.similar_median, a.details
               FROM predictions p JOIN auctions a USING(auction_id)
               WHERE a.final=1 AND a.status='finished' AND a.bid IS NOT NULL
               ORDER BY a.end DESC LIMIT 500""").fetchall()

    def set_worlds(self, worlds):
        with self.db:
            self.db.execute("DELETE FROM worlds")
            self.db.executemany("INSERT INTO worlds VALUES(?,?,?)",
                                [(n, json.dumps(w), now()) for n, w in worlds.items()])

    def worlds(self):
        return {r["name"]: json.loads(r["data"]) for r in self.db.execute("SELECT * FROM worlds")}
