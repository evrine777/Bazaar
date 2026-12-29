"""Public pre-close observations and independently verified results. No personal settings."""
import json
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

import config
import export
from live_feed import outcome, stamp
from parser import ParseError

DAYS = 14
REQUEST_LIMIT = 16
SCHEMA = """
CREATE TABLE IF NOT EXISTS flip_observations (
  id INTEGER PRIMARY KEY, ends INTEGER NOT NULL, observed INTEGER NOT NULL,
  snapshot TEXT NOT NULL, priority INTEGER NOT NULL,
  checked INTEGER, attempts INTEGER NOT NULL DEFAULT 0, status TEXT, price INTEGER, source TEXT
);
CREATE INDEX IF NOT EXISTS flip_due ON flip_observations(status,ends);
"""
FIELDS = "id name voc world level skill value bid has_bid seen end n low mid high peak".split()
ERRORS = (ValueError, KeyError, TypeError, ParseError, requests.RequestException)


def remember(db, scan):
    """Keep the last actual pre-close snapshot, even after a bid crosses 10k."""
    at = stamp(scan["at"])
    rows = []
    for row in scan["rows"]:
        try:
            end = stamp(row["end"])
            if not (stamp(row["seen"]) < end and at < end and type(row["id"]) is int):
                continue
            body = {k: row[k] for k in FIELDS if k in row}
            body["at"] = scan["at"]
            # Prioritize the most informative results when there is a backlog.
            priority = 2 if not row.get("mid") else int(row["bid"] > row["mid"])
            rows.append((row["id"], int(end.timestamp()), int(at.timestamp()),
                         json.dumps(body, separators=(",", ":"), ensure_ascii=False), priority))
        except ERRORS:
            continue
    with db:
        db.executemany("""
          INSERT INTO flip_observations(id,ends,observed,snapshot,priority) VALUES(?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,observed=excluded.observed,
            priority=excluded.priority
          WHERE status IS NULL AND observed < excluded.observed AND ends=excluded.ends
            AND json_extract(snapshot,'$.name')=json_extract(excluded.snapshot,'$.name')
            AND json_extract(snapshot,'$.world')=json_extract(excluded.snapshot,'$.world')
            AND (json_extract(snapshot,'$.mid') IS NULL OR json_extract(excluded.snapshot,'$.mid') IS NOT NULL)
        """, rows)


def verified(original, result, archive=False):
    """An ID mismatch, a stale listing or the last bid alone is not a result."""
    if result.get("auction_id") != original["id"]:
        return None, None
    for incoming, field in (("character_name", "name"), ("world", "world")):
        if result.get(incoming) and result[incoming].casefold() != original[field].casefold():
            return None, None
    end = stamp(original["end"])
    if archive:
        if result["live"] is not False or stamp(result["auction_end"]) != end or stamp(result["scraped_at"]) < end:
            return None, None
        if result["cancelled"] is True:
            return "cancelled", None
        if result["cancelled"] is not False or type(result["has_been_bidded"]) is not bool:
            return None, None
        status = "sold" if result["has_been_bidded"] else "unsold"
        price = result["bid_value"]
    else:
        if result.get("ends_at") and stamp(result["ends_at"]) != end:
            return None, None
        status, price = outcome(result)
    if status == "sold" and type(price) is int and price >= max(57, original["bid"]):
        return "sold", price
    if status == "unsold" and not original["has_bid"]:
        return "unsold", None
    if status == "cancelled":
        return "cancelled", None
    return None, None


def resolve_archive(db, now):
    """Read only local daily parquet files when the valuation archive is available."""
    folder = Path(config.ARCHIVE_DIR) / "auctions"
    if not folder.exists():
        return
    pending = dict(db.execute("SELECT id,snapshot FROM flip_observations WHERE status IS NULL AND ends<=?",
                              (int(now.timestamp()),)))
    if not pending:
        return
    import pyarrow.parquet as pq
    start = (now - timedelta(days=DAYS+1)).date().isoformat()
    cols = "auction_id character_name world auction_end bid_value has_been_bidded cancelled live scraped_at".split()
    with db:
        for path in sorted(folder.glob("*.parquet")):
            if path.stem < start:
                continue
            for record in pq.read_table(path, columns=cols).to_pylist():
                key = record["auction_id"]
                if key not in pending:
                    continue
                try:
                    status, price = verified(json.loads(pending[key]), record, True)
                except ERRORS:
                    continue
                if status:
                    db.execute("UPDATE flip_observations SET status=?,price=?,source='tibiagram',checked=? WHERE id=?",
                               (status, price, int(now.timestamp()), key))
                    pending.pop(key)


def resolve(db, client, now):
    """Bound retries and time. Let a site block propagate to the existing pause handler."""
    t = int(now.timestamp())
    due = db.execute("""
        SELECT id,snapshot FROM flip_observations
        WHERE status IS NULL AND ends<=? AND ends>=? AND
          (checked IS NULL OR checked<=? - CASE WHEN attempts<2 THEN 1500 ELSE 21600 END)
        ORDER BY attempts,priority,ends,id LIMIT ?
    """, (t-120, t-3*86400, t, REQUEST_LIMIT)).fetchall()
    deadline = time.monotonic() + 85
    errors = 0
    for key, snapshot in due:
        if time.monotonic() >= deadline or errors >= 3:
            break
        status = price = None
        try:
            result = client.get(f"/auctions/{key}")["auction"]
            if not isinstance(result, dict):
                raise ParseError("Brak wyniku")
            status, price = verified(json.loads(snapshot), result)
        except ERRORS:
            errors += 1
        with db:
            db.execute("""UPDATE flip_observations SET status=?,price=?,source=?,checked=?,attempts=attempts+1
                          WHERE id=?""", (status, price, "exiva" if status else None, t, key))


def report(db, now):
    t = int(now.timestamp())
    rows = []
    for snapshot, end, status, price, source, checked in db.execute("""
          SELECT snapshot,ends,status,price,source,checked FROM flip_observations
          WHERE ends BETWEEN ? AND ? ORDER BY ends DESC,id DESC""", (t-DAYS*86400, t)):
        rows.append(dict(json.loads(snapshot), result=status or ("pending" if t-end<=3*86400 else "unknown"),
                         final=price if status=="sold" else None, source=source, checked=checked))
    return dict(schema=1, at=now.isoformat(), days=DAYS, rows=rows)


def update(db, scan, client, previous=Path("flips.json")):
    db.executescript(SCHEMA)
    if previous.is_file():
        try:
            remember(db, json.loads(previous.read_text(encoding="utf-8")))
        except (OSError, *ERRORS):
            print("Brak wcześniejszego skanu flipów do importu")
    remember(db, scan)
    now = datetime.now(timezone.utc)
    with db:
        db.execute("DELETE FROM flip_observations WHERE ends<?", (int(now.timestamp())-DAYS*86400,))
    try:
        resolve_archive(db, now)
    except (OSError, *ERRORS) as exc:
        print(f"Brak uzupełnienia z archiwum ({type(exc).__name__})")
    try:
        resolve(db, client, now)
    finally:
        data = report(db, now)
        export.write(data, "flip-results.json")
        n = len(data["rows"])
        print(f"Historia flipów: {n} zakończonych, {sum(a['result']=='sold' for a in data['rows'])} z ceną końcową")
