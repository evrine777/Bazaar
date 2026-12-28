"""Track the last observed/delivered bids of all auctions in the EK ranking.

Independent of the bargain threshold. The baseline advances only after the
combined Discord notification is acknowledged, so failed sends are retried.
"""
SCHEMA = """
CREATE TABLE IF NOT EXISTS rank_bid_state(
    auction_id INTEGER PRIMARY KEY, bid INTEGER NOT NULL, bid_type TEXT NOT NULL);
"""
VALID_TYPES = ("Minimum Bid", "Current Bid")

def valid(row):
    return row["bid"] is not None and row["bid_type"] in VALID_TYPES

def seed(db, rows):
    """First observation is a baseline, not a notification."""
    with db:
        db.executemany(
            "INSERT OR IGNORE INTO rank_bid_state VALUES(?,?,?)",
            [(r["id"], r["bid"], r["bid_type"]) for r in rows if valid(r)])

def seed_previous(db, store, seen_ids):
    """Use the preceding successful scan when enabling this feature."""
    ids = set(seen_ids or [])
    if not ids:
        return
    seed(db, [{"id": a["auction_id"], "bid": a["bid"], "bid_type": a["bid_type"]}
              for a in store.rows("final=0 AND details IS NOT NULL")
              if a["auction_id"] in ids and "Knight" in a["vocation"]])

def merge(db, rows, events, now):
    """At most one embed per auction, merging price changes into existing alerts."""
    from datetime import datetime
    rows = [r for r in rows if valid(r) and datetime.fromisoformat(r["end_utc"]) > now]
    seed(db, rows)
    baseline = {r[0]: (r[1], r[2]) for r in db.execute(
        "SELECT auction_id, bid, bid_type FROM rank_bid_state")}
    combined = {e["row"]["id"]: e for e in events}
    for r in rows:
        prior = baseline.get(r["id"])
        current = (r["bid"], r["bid_type"])
        if prior is None or prior == current:
            continue
        e = combined.get(r["id"])
        if e is None:
            e = {"row": r, "type": "bid", "marks": [], "previous": None}
            events.append(e)
            combined[r["id"]] = e
        elif e["type"] == "ending":
            # The time until the end is already in every message.
            e["type"] = "bid"
        e["rank_bid"] = True
        e["previous"] = prior[0] if prior[0] != current[0] else None
        e["first_bid"] = prior[1] == "Minimum Bid" and current[1] == "Current Bid"
        e["marks"] = list(dict.fromkeys(e["marks"] + ["bid"] +
                         (["licytacja"] if current[1] == "Current Bid" else [])))
    return events

def mark(db, event):
    """Called in the same transaction as the existing delivered-alert marks."""
    if event.get("rank_bid"):
        r = event["row"]
        db.execute("INSERT OR REPLACE INTO rank_bid_state VALUES(?,?,?)",
                   (r["id"], r["bid"], r["bid_type"]))
