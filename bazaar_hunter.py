#!/usr/bin/env python3
"""Bazaar Hunter - monitor i wycena postaci z Tibia Char Bazaar.

  python bazaar_hunter.py scan                jeden przebieg
  python bazaar_hunter.py watch --minutes 60  pętla
  python bazaar_hunter.py top                 ranking z wyceną, CSV i raport.md
  python bazaar_hunter.py explain <id>        pełne uzasadnienie jednej aukcji
  python bazaar_hunter.py backtest            jak bardzo myli się wycena
  python bazaar_hunter.py history <id>        historia bidów aukcji
"""

import argparse
import json
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone

import requests

import analysis
import config
import exiva
import features
import report
import scoring
import similarity
import transfer
from client import Blocked, Client
from parser import ParseError, parse_details, parse_list
from store import Store, now
from live_feed import scan


def fetch_details(client, store, auction_id):
    header, details = parse_details(client.auction_page(auction_id))
    header["auction_id"] = auction_id
    store.save(header)
    store.save_details(auction_id, details)
    return header


def official_scan(store):
    client = Client()
    try:
        store.set_worlds(client.worlds())
    except (requests.RequestException, KeyError, ValueError, Blocked) as e:
        print(f"Uwaga: nie odświeżono danych o światach ({e})")

    # 1. lista
    auctions, pages, results = parse_list(client.list_page(1))
    last = min(pages, config.MAX_LIST_PAGES)
    for page in range(2, last + 1):
        more, pages_now, _ = parse_list(client.list_page(page))
        auctions += more
        last = min(max(last, pages_now), config.MAX_LIST_PAGES)
    unique = {a["auction_id"]: a for a in auctions}
    changed = sum(store.save(a) for a in unique.values())
    print(f"Lista: {len(unique)}/{results} aukcji, nowe lub zmienione: {changed}")
    if len(unique) < results:
        print("Uwaga: lista niepełna (limit stron albo zmiany w trakcie pobierania)")

    errors = 0

    def safe_fetch(auction_id):
        nonlocal errors
        try:
            return fetch_details(client, store, auction_id)
        except (ParseError, requests.RequestException) as e:
            errors += 1
            print(f"  aukcja {auction_id}: {e}")

    # 2. szczegóły: najpierw nowe, potem kończące się najszybciej
    stale = (datetime.now(timezone.utc)
             - timedelta(hours=config.DETAILS_REFRESH_HOURS)).isoformat(timespec="seconds")
    todo = [r for r in store.rows("final=0 AND (details IS NULL OR details_at<? "
                                 "OR json_extract(details, '$.v') IS NULL)", (stale,))
            if r["auction_id"] in unique]
    todo.sort(key=lambda r: (r["details"] is not None, r["end"] or "~"))
    for row in todo[:config.MAX_DETAILS_PER_RUN]:
        safe_fetch(row["auction_id"])
    print(f"Szczegóły: {min(len(todo), config.MAX_DETAILS_PER_RUN)} pobranych/prób, "
          f"czeka: {max(0, len(todo) - config.MAX_DETAILS_PER_RUN)}")

    # 3. domknięcie zakończonych (cena końcowa); tibia.com pokazuje je przez ograniczony czas
    # nierozstrzygnięte pytamy ponownie najwyżej co 6 godzin
    again = (datetime.now(timezone.utc) - timedelta(hours=6)).isoformat(timespec="seconds")
    ended = store.rows("final=0 AND end<? AND (details_at IS NULL OR details_at<end "
                       "OR details_at<?) ORDER BY end LIMIT ?",
                       (now(), again, config.MAX_FINALIZE_PER_RUN))
    gone = (datetime.now(timezone.utc) - timedelta(days=31)).isoformat(timespec="seconds")
    for row in ended:
        header = safe_fetch(row["auction_id"])
        # "currently processed" to jeszcze nie koniec; po 31 dniach przestajemy próbować
        done = ("finished", "cancelled", "will be transferred at the next server save")
        if (header and header["status"] in done) or row["end"] < gone:
            store.mark_final(row["auction_id"])
    if errors:
        print(f"Błędy: {errors}")


def load_valuator(args=None):
    """Wycena albo None (z komunikatem), gdy brakuje bibliotek lub archiwum."""
    try:
        import sales
        import valuation
        if not (args and args.offline):
            try:
                sales.update_archive()
            except (OSError, subprocess.CalledProcessError) as e:
                print(f"Uwaga: nie zaktualizowano archiwum ({e})")
        sold, unsold = sales.load()
        print(f"Uczę wycenę na {len(sold)} transakcjach (to chwilę trwa)...")
        return valuation.Valuator(sold, unsold)
    except ImportError as e:
        print(f"Brak wyceny: pip install -r requirements.txt ({e})")
    except ValueError as e:
        print(f"Brak wyceny: {e}")


def evaluate(row, worlds, valuator, weights, online=True, weapon=None):
    """Pełna ocena jednej aukcji: wycena, koszty, ocena, uzasadnienie."""
    d = json.loads(row["details"])
    ok, why = analysis.transfer_check(row["world"], config.TARGET_WORLD, worlds,
                                      d["world_transfer"])
    x = features.from_scan(row["level"], row["world"], d)
    x["weapon"] = weapon or d.get("weapon") or ("axe" if "axe" in config.qualified(d) else "sword")
    v = valuator.value(x) if valuator else {
        "value": None, "low": None, "high": None, "confidence": None, "reason": "brak archiwum",
        "comps": [], "asking": None, "effects": [], "structure": None}
    end = datetime.fromisoformat(row["end"])
    clock = datetime.now(timezone.utc)
    hours = (end - clock).total_seconds() / 3600
    route = transfer.quote(row["world"], config.TARGET_WORLD, d.get("world_transfer"),
                           weights["costs"], end=end, now=clock, allowed=ok)
    # Match the model's archived feature caps, but show and rank the full counts.
    ranked = dict(x)
    if d.get("gems") is not None:
        ranked["greater_gems"] = sum(g["gem"].startswith("Greater") for g in d["gems"])
    if d.get("proficiencies") is not None:
        ranked["mastery"] = sum(w["mastery"] is True for w in d["proficiencies"])

    # Kto przenosi postać, temu liczy się wartość na świecie docelowym. Limit, różnica
    # i ocena biorą niższą z dwóch kwot, żeby nie przepłacić za drogi świat.
    moved = None
    if hasattr(valuator, "on_world") and row["world"] != config.TARGET_WORLD:
        moved = valuator.on_world(x, config.TARGET_WORLD, v)
    safe = {**v, **moved} if moved and moved["value"] < v["value"] else v

    missing, unknown = scoring.key_quests(
        d.get("quest_lines"), (d.get("hidden") or {}).get("quest_lines"), weights["key_quests"])
    big = ("Soul War", "Primal Ordeal")
    ranked["free_quests"] = None if set(big) & set(unknown) else len(set(big) & set(missing))
    shop = [x[k] for k in features.STORE]
    ranked["store"] = None if None in shop else sum(shop)

    similar = valuator.market(v["comps"]) if hasattr(valuator, "market") else None

    display_comps = v["comps"][:5]
    if v["comps"] and hasattr(valuator, "cut"):
        display_comps = similarity.closest(x, v["comps"], valuator.cut)

    def scenario(cost):
        money = scoring.money(safe, row["bid"], cost, ok, weights,
                              similar["median"] if similar else None)
        points, parts, coverage = scoring.score(ranked, v, money["gap_pct"], ok, weights,
                                                hours, at_home=row["world"] == config.TARGET_WORLD)
        total = row["bid"] + cost if cost is not None and row["bid"] is not None else None
        return dict(**money, score=points, parts=parts, data_pct=coverage, extra_cost=cost, total_tc=total)

    immediate = scenario(route["extra_cost"])
    waiting = scenario(weights["costs"]["transfer"]) if route["transfer_kind"] == "express" else None
    notes = []
    if v["confidence"]:
        if row["bid_type"] == "Minimum Bid":
            notes.append("cena to minimum ofertowe, nikt jeszcze nie licytuje")
        else:
            notes.append("to bieżący bid, nie cena końcowa")
        if ok is None:
            notes.append("transfer niepotwierdzony")
        if hours > 24:
            notes.append(f"do końca {hours / 24:.1f} dnia".replace(".", ",") + ", bid może mocno wzrosnąć")
    return {
        **route, **immediate, "source_at": d.get("source_at"), "similar": similar, "waiting": waiting, "id": row["auction_id"], "name": row["name"],
        "level": row["level"], "world": row["world"], "weapon": x["weapon"],
        "sword": x["sword"], "axe": x["axe"], "charm": x["charm"],
        "boss": x["boss"], "greater_gems": ranked["greater_gems"], "mastery": ranked["mastery"],
        "quests": x["quests"], "free_quests": ranked["free_quests"], "store": ranked["store"], "store_items": x["store_items"], "bid_type": row["bid_type"], "bid": row["bid"],
        "value": v["value"], "value_low": v["low"], "value_high": v["high"],
        "value_target": moved["value"] if moved else None,
        "confidence": v["confidence"] or "brak wyceny", "reason": v["reason"],
        "transfer": {True: "TAK", False: "NIE", None: "?"}[ok], "transfer_info": why,
        "end_utc": row["end"], "notes": ". ".join(notes),
        "effects": v["effects"], "structure": v.get("structure"), "braki": ", ".join(d.get("missing", [])), "comps": display_comps, "asking": v["asking"],
        "missing_quests": missing, "unknown_quests": unknown,
        "exiva": exiva.reference(row["level"], fetch=online),
        "history": valuator.previous_sales(row["name"]) if valuator else [],
    }


def ranking(store, valuator, online=True, weapon=None, seen=None):
    worlds, weights = store.worlds(), scoring.load_weights()
    rows = [evaluate(r, worlds, valuator, weights, online, weapon)
            for r in store.rows("final=0 AND details IS NOT NULL AND end>?", (now(),))
            if "Knight" in r["vocation"] and (seen is None or r["auction_id"] in seen)
            and (not weapon or weapon in config.qualified(json.loads(r["details"])))]
    # nie do przeniesienia na koniec, reszta według oceny
    return sorted(rows, key=lambda x: (x["transfer"] == "NIE", -x["score"]))


def show_top(store, count, valuator, online=True):
    rows = ranking(store, valuator, online)
    if not rows:
        print("Brak trwających aukcji ze szczegółami. Uruchom najpierw: scan")
        return
    report.write_csv(rows, "ranking.csv")
    report.write_markdown(rows, "raport.md")
    for r in rows[:count]:
        print(report.line(r))
    print(f"Pełne dane: ranking.csv, uzasadnienia: raport.md ({len(rows)} aukcji)")


def show_backtest(valuator):
    report.print_backtest(valuator)


def main():
    ap = argparse.ArgumentParser(description="Bazaar Hunter")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("scan", "watch", "top", "explain", "backtest", "history"):
        p = sub.add_parser(name)
        p.add_argument("--offline", action="store_true",
                       help="nie pobieraj archiwum ani Exiva Trade")
        if name == "watch":
            p.add_argument("--minutes", type=int, default=60)
        if name == "top":
            p.add_argument("--count", type=int, default=15)
        if name in ("explain", "history"):
            p.add_argument("auction_id", type=int)
    args = ap.parse_args()
    store = Store(config.DB_PATH)

    if args.cmd == "history":
        for h in store.history(args.auction_id):
            print(h["seen_at"], h["bid_type"], h["bid"], h["status"], "koniec", h["end"])
    elif args.cmd == "top":
        show_top(store, args.count, load_valuator(args), not args.offline)
    elif args.cmd == "explain":
        rows = store.rows("auction_id=? AND details IS NOT NULL", (args.auction_id,))
        if not rows:
            sys.exit("Nie ma szczegółów tej aukcji w bazie (uruchom scan)")
        print(report.block(evaluate(rows[0], store.worlds(), load_valuator(args),
                                    scoring.load_weights(), not args.offline)))
    elif args.cmd == "backtest":
        valuator = load_valuator(args)
        if valuator:
            show_backtest(valuator)
    else:
        valuator, loaded = None, None
        while True:
            try:
                scan(store)
                if loaded != datetime.now(timezone.utc).date():  # archiwum raz dziennie
                    valuator, loaded = load_valuator(args), datetime.now(timezone.utc).date()
                show_top(store, 10, valuator, not args.offline)
            except Blocked as e:
                sys.exit(f"STOP: {e}\nSkaner nie obchodzi zabezpieczeń.")
            except (ParseError, requests.RequestException) as e:
                if args.cmd == "scan":
                    sys.exit(f"Błąd: {e}")
                print(f"Błąd przebiegu: {e}")
            if args.cmd == "scan":
                break
            time.sleep(max(args.minutes, 15) * 60)


if __name__ == "__main__":
    main()
