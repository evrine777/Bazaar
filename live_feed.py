"""Public listings and free character details from Exiva Trade. No login or paid fields."""
import json
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode
from urllib.robotparser import RobotFileParser

import requests

import config
import auction_details
from portal_quotes import exiva_quote
from client import Blocked, Client
from parser import ParseError

BASE = "https://api.exivatrade.com"
MAX_AGE = timedelta(hours=4)


class Feed(Client):
    def get(self, path):
        if self.robots is None:
            r = self._get(BASE + "/robots.txt", retry=False)
            if r.status_code != 404:
                r.raise_for_status()
            self.robots = RobotFileParser()
            self.robots.parse(r.text.splitlines() if r.ok else [])
        url = BASE + path
        if not self.robots.can_fetch(config.USER_AGENT, url):
            raise Blocked("Exiva Trade nie zezwala na pobranie danych")
        response = self._get(url, retry=False)
        response.raise_for_status()
        obj = response.json()
        if not isinstance(obj, dict):
            raise ParseError("Nieznany format odpowiedzi Exiva Trade")
        return obj

    def listings(self):
        # OR between weapons. A single multi-skill filter could require BOTH skills.
        found = {}
        for weapon, minimum in config.skill_limits().items():
            items = self._pages(weapon, minimum)
            print(f"Exiva Trade: {weapon} {minimum}+ · {len(items)} ofert przed weryfikacją")
            for item in items:
                found.setdefault(int(item["auction_id"]), item)
            if not minimum:  # an unfiltered query already includes both groups
                break
        return list(found.values())

    def _pages(self, weapon, minimum):
        found = {}
        for page in range(1, config.MAX_LIST_PAGES + 1):
            params = dict(page_size=50, page=page, min_level=config.LEVEL_FROM,
                          max_level=config.LEVEL_TO)
            if minimum:
                params["skill_min"] = f"{weapon}:{minimum}"
            params["sort"] = "ending_soon"
            data = self.get("/auctions/current?" + urlencode(params))
            items, total = data.get("items"), data.get("total")
            if not isinstance(items, list) or type(total) is not int or total < 0:
                raise ParseError("Brak listy lub liczby aukcji")
            for item in items:
                found[int(item["auction_id"])] = item
            if len(found) == total:
                return list(found.values())
            if not items or len(found) > total:
                break
        raise ParseError("Lista aukcji jest niepełna, zachowuję poprzedni skan")


def stamp(text):
    t = datetime.fromisoformat(text)
    if t.tzinfo is None:
        raise ParseError("Data bez strefy czasowej")
    return t.astimezone(timezone.utc)


def number(n):
    return n if type(n) is int and n >= 0 else None


def header(item):
    current = number(item["current_bid_tc"])
    bid = current if current is not None else number(item["minimum_bid_tc"])
    if not bid or not item["world"] or not item["character_name"]:
        raise ParseError("Niepełne podstawowe dane aukcji")
    return dict(auction_id=int(item["auction_id"]), name=item["character_name"],
                level=int(item["level"]), vocation=item["vocation"], world=item["world"],
                start=stamp(item["started_at"]).isoformat() if item.get("started_at") else None,
                end=stamp(item["ends_at"]).isoformat(), bid=bid,
                bid_type="Current Bid" if current is not None else "Minimum Bid",
                status="in progress")


def details(item, doc):
    raw = doc.get("auction") or {}
    if doc and raw.get("auction_id") != item["auction_id"]:
        raise ParseError("Szczegóły z innej aukcji")
    skills = {s["skill"]: number(s["level"]) for s in doc.get("skills") or []}
    spent = number(raw.get("charm_points_spent"))
    available = number(raw.get("charm_points_available"))
    # The listing contains spent points only. Zero available is valid.
    total = spent + available if None not in (spent, available) else None
    primary = item.get("primary_skill")
    def fighting(weapon):
        key = weapon + "_fighting"
        return skills.get(key, number(item.get("primary_skill_level")) if primary == key else None)

    d = dict(source="Exiva Trade", world_transfer=None, sword=fighting("sword"), axe=fighting("axe"),
             charm_total=total, charm_available=available, charm_spent=spent,
             boss_points=number(raw.get("boss_points", item.get("boss_points"))),
             magic=skills.get("magic_level", number(item.get("magic_level"))),
             shielding=skills.get("shielding", number(item.get("shielding_level"))))
    for k in ("achievement_points", "bonus_promotion_points", "animus_masteries"):
        d[k] = number(raw.get(k))
    d["missing"] = [k for k in ("charm_total", "boss_points") if d[k] is None]
    if d["sword"] is None and d["axe"] is None:
        d["missing"].append("skill")
    return d


def outcome(a):
    """(status, cena w TC) zakończonej aukcji albo (None, None), gdy wyniku jeszcze nie ma."""
    won = number(a.get("winning_bid_tc"))
    if a.get("owner_cancelled") is True or a.get("status") == "cancelled":
        return "cancelled", None
    if won and a.get("status") != "active":
        return "sold", won
    if a.get("status") in ("unsold", "no_bids"):
        return "unsold", number(a.get("minimum_bid_tc"))
    return None, None


def close_ended(store, client, now):
    # Never infer a sale from a disappearing listing or its last observed bid.
    for row in store.rows("final=0 AND end<=? AND end>? ORDER BY end DESC LIMIT ?",
                          (now.isoformat(), (now - timedelta(days=7)).isoformat(),
                           config.MAX_FINALIZE_PER_RUN)):
        aid = row["auction_id"]
        try:
            a = client.get(f"/auctions/{aid}")["auction"]
            if a["auction_id"] != aid:
                continue
            status, price = outcome(a)
            if status == "cancelled":
                update = dict(status="cancelled", bid=None, bid_type="Cancelled")
            elif status == "sold":
                update = dict(status="finished", bid=price, bid_type="Winning Bid")
            elif status == "unsold":
                update = dict(status="finished", bid=price, bid_type="Minimum Bid")
            else:
                continue
            store.save({**dict(row), **update})
            store.mark_final(aid)
        except (requests.RequestException, KeyError, TypeError, ValueError, ParseError):
            print(f"Brak wyniku aukcji {aid}")


def scan(store, client=None, now=None):
    client = client or Feed()
    try:
        worlds = Client().worlds()
        if worlds:
            store.set_worlds(worlds)
    except (requests.RequestException, KeyError, TypeError, ValueError, Blocked):
        print("Brak nowych danych o światach")
    try:
        items = client.listings()
        now = now or datetime.now(timezone.utc)
        valid = []
        store.skipped_stale = 0
        for it in items:
            if it["status"] != "active" or stamp(it["ends_at"]) <= now:
                continue
            if it["vocation"] not in ("Elite Knight", "Knight") or not config.LEVEL_FROM <= int(it["level"]) <= config.LEVEL_TO:
                continue
            if not -timedelta(minutes=10) <= now - stamp(it["last_scraped_at"]) <= MAX_AGE:
                store.skipped_stale += 1
                continue
            valid.append((header(it), it))
        if store.skipped_stale:
            print(f"::warning::Pomijam {store.skipped_stale} EK z nieaktualną ceną")
            if not valid:
                raise ParseError("Brak aktualnych cen EK. Wstrzymuję alerty")
        if items and not valid and not any(stamp(it["ends_at"]) > now for it in items):
            raise ParseError("Źródło zwróciło wyłącznie zakończone aukcje")
        cached = {r["auction_id"]: json.loads(r["details"]) for r in
                  store.rows("final=0 AND details IS NOT NULL")}
        records, calls = [], 0
        for h, it in valid:
            aid = h["auction_id"]
            d = cached.get(aid, {})
            # Pre-Axe cache rows have no axe key. Recheck them without discarding a
            # verified Sword, transfer or charm balance if a detail request fails.
            if d.get("source") != "Exiva Trade" or d.get("missing") or "axe" not in d:
                doc = {}
                if calls < config.MAX_DETAILS_PER_RUN:
                    calls += 1
                    try:
                        doc = client.get(f"/auctions/{aid}")
                    except (requests.RequestException, ParseError):
                        print(f"Brak szczegółów aukcji {aid}, ponowię przy kolejnym skanie")
                fresh = details(it, doc)
                if d.get("source") == "Exiva Trade":
                    for field, value in fresh.items():
                        if value is not None and field != "missing":
                            d[field] = value
                    if doc:
                        d.setdefault("axe", None)
                else:
                    d = fresh
            weapons = config.qualified(d)
            if not weapons:
                continue
            d["weapon"] = config.WEAPON if config.WEAPON in weapons else weapons[0]
            d["missing"] = [k for k in ("charm_total", "boss_points") if d.get(k) is None]
            d["source_at"] = stamp(it["last_scraped_at"]).isoformat()
            # Refresh from the same listing as the bid, even when skills are cached.
            d["exiva_quote"] = exiva_quote(it)
            records.append((h, d))
        if valid and not records:
            raise ParseError("Brak potwierdzenia skilla Axe lub Sword w danych")
    except (TypeError, KeyError, ValueError, AttributeError) as exc:
        raise ParseError(f"Zmieniony format Exiva Trade ({type(exc).__name__})") from exc
    auction_details.enrich(records, now)
    for h, d in records:
        store.save(h)
        store.save_details(h["auction_id"], d)
    print(f"Exiva Trade: {len(records)} EK, szczegóły pobrane lub ponowione: {calls}")
    close_ended(store, client, now)
    return [h["auction_id"] for h, d in records]
