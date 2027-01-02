#!/usr/bin/env python3
"""Przebieg automatyczny (GitHub Actions): skan, wycena i alerty na Discordzie.

  python monitor.py run    jeden przebieg z alertami
  python monitor.py test   sprawdza Discord, Exiva Trade, TibiaData i archiwum

Adres webhooka czytany jest tylko ze zmiennej DISCORD_WEBHOOK_URL i nigdy nie trafia
do logów ani do bazy.
"""

import json
import os
import pickle
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone

import requests

import bazaar_hunter
import bid_alerts
import collector
import config
from report import skill_text
import decision
import export
import portal_quotes
from client import Blocked, Client
from parser import ParseError
from live_feed import Feed
from store import Store

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_PATH = os.path.join("model-cache", "model.pkl")
AUCTION_URL = ("https://www.tibia.com/charactertrade/?subtopic=currentcharactertrades"
               "&page=details&auctionid={}")
PER_MESSAGE = 8
SCHEMA = """
CREATE TABLE IF NOT EXISTS alerts(
  auction_id INTEGER, kind TEXT, bid INTEGER, sent_at TEXT, PRIMARY KEY(auction_id, kind));
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
"""
STYLE = {"new": ("🆕 Nowa atrakcyjna aukcja", 0x2ECC71),
         "watch": ("⭐ Obserwowana aukcja", 0xF1C40F),
         "above": ("⛔ Bid przekroczył Twoje maksimum", 0xE74C3C),
         "ending": ("⏰ Kończy się", 0xE67E22),
         "bid": ("💰 Zmiana bidu", 0x3498DB)}


def utcnow():
    return datetime.now(timezone.utc)


def load_settings():
    with open(os.path.join(HERE, "alerts.json"), encoding="utf-8") as f:
        settings = json.load(f)
    settings.update(budget_tc=config.BUDGET_TC, watch_ids=config.WATCH_IDS)
    return settings


class Discord:
    def __init__(self, url, session=requests, pause=1.0):
        self.url, self.session, self.pause = url, session, pause
        self.failed = False

    def send(self, content=None, embeds=None):
        """True po potwierdzonym dostarczeniu."""
        success = self._send(content, embeds) if self.url else False
        if not success:
            self.failed = True
        return success

    def _send(self, content, embeds):
        body = {"content": content or "", "embeds": embeds or [],
                "allowed_mentions": {"parse": []}}
        for _ in range(4):
            try:
                r = self.session.post(self.url, json=body, params={"wait": "true"}, timeout=30)
            except requests.RequestException as e:
                # treść wyjątku zawiera adres webhooka, więc wypisujemy tylko typ
                print(f"Discord: błąd połączenia ({type(e).__name__})")
                return False
            if r.status_code == 429:
                try:
                    wait = float(r.json()["retry_after"])
                except (ValueError, KeyError):
                    wait = 5
                time.sleep(min(wait, 60))
                continue
            if 200 <= r.status_code < 300:
                print(f"Discord potwierdził przyjęcie wiadomości (HTTP {r.status_code})")
                time.sleep(self.pause)
                return True
            print(f"Discord: odpowiedź HTTP {r.status_code}")
            return False
        return False


class Muted(Discord):
    """Alerty wyłączone w alerts.json: nic nie wychodzi, a zdarzenia liczą się jako obsłużone,
    więc po ponownym włączeniu nie przyjdzie zaległa paczka."""

    def send(self, content=None, embeds=None):
        return True


class State:
    """Co już wysłano i stan ostatnich przebiegów (w tej samej bazie co historia)."""

    def __init__(self, store):
        self.db = store.db
        self.db.executescript(SCHEMA + bid_alerts.SCHEMA)

    def get(self, key, default=None):
        row = self.db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def set(self, key, value):
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (key, json.dumps(value)))

    def sent(self):
        out = {}
        for r in self.db.execute("SELECT auction_id, kind, bid FROM alerts"):
            out.setdefault(r[0], {})[r[1]] = r[2]
        return out

    def mark(self, events, now):
        with self.db:
            for event in events:
                self.db.executemany(
                    "INSERT OR REPLACE INTO alerts VALUES(?,?,?,?)",
                    [(event["row"]["id"], kind, event["row"]["bid"], now.isoformat())
                     for kind in event["marks"]])
                bid_alerts.mark(self.db, event)


def attractive(r, settings, now=None):
    if r["bid"] is None:
        return False
    if r["id"] in settings["watch_ids"]:
        return True
    verdict = decision.signal(r, now or utcnow(), settings["budget_tc"])
    if verdict == "unvalued":
        return settings["include_unvalued"] and r["score"] >= settings["unvalued_min_score"]
    return verdict == "worth" and r["score"] >= settings["min_score"]


def plan(rows, sent, settings, now):
    """Czysta funkcja: które alerty wysłać teraz. Najwyżej jeden na aukcję."""
    new, other = [], []
    for r in sorted(rows, key=lambda x: -x["score"]):
        hours = (datetime.fromisoformat(r["end_utc"]) - now).total_seconds() / 3600
        if hours <= 0 or r["bid"] is None:
            continue
        marks = sent.get(r["id"], {})
        started = r["bid_type"] == "Current Bid"
        if "new" not in marks:
            if attractive(r, settings, now):
                keys = ["new", "bid"] + (["licytacja"] if started else [])
                # progi już minięte: nie wysyłaj osobno "kończy się" zaraz po "nowa"
                keys += [f"end:{t}" for t in settings["ending_hours"] if hours <= t]
                kind = "watch" if r["id"] in settings["watch_ids"] else "new"
                new.append({"row": r, "type": kind, "marks": keys, "previous": None})
            continue
        watched = r["id"] in settings["watch_ids"]
        if not watched and (r["transfer"] != "TAK" or "above" in marks):
            continue
        limit = decision.ceiling(r, settings["budget_tc"])
        above = limit is not None and r["bid"] > limit
        keys, kind = [], None
        changed = r["bid"] != marks.get("bid") or (started and "licytacja" not in marks)
        if settings["bid_changes"] and changed:
            kind = "above" if above and "above" not in marks else "bid"
            keys = ["bid"] + (["licytacja"] if started else []) + (["above"] if above else [])
        due = [t for t in settings["ending_hours"] if hours <= t and f"end:{t}" not in marks]
        if due and (watched or not above):
            kind = "ending"
            keys += [f"end:{t}" for t in due]
        if kind:
            previous = marks.get("bid") if marks.get("bid") != r["bid"] else None
            other.append({"row": r, "type": kind, "marks": keys, "previous": previous})
    events = other + new[: settings["max_new_per_run"]]
    for event in events:
        event["limit"] = decision.ceiling(event["row"], settings["budget_tc"])
    return events


def tc(value):
    return "?" if value is None else f"{value:,.0f}".replace(",", " ")


def transfer_line(row):
    note = row.get("cost_note", row.get("transfer", "?"))
    total = row.get("total_tc")
    return f"{note} · razem **{tc(total)} TC**" if total is not None else note


def embed(event):
    r = event["row"]
    title, color = STYLE[event["type"]]
    if event["type"] == "new" and r["value"] is None:
        # A high character score is not evidence that the asking price is low.
        title, color = "🔎 Do sprawdzenia · brak wyceny", 0xE2A740
    end = int(datetime.fromisoformat(r["end_utc"]).timestamp())
    price = f"{'Bid' if r['bid_type'] == 'Current Bid' else 'Minimum'}: **{tc(r['bid'])} TC**"
    if event["previous"] is not None:
        price += f" (poprzednio {tc(event['previous'])})"
    if event.get("first_bid"):
        price += " · pierwsza oferta"
    limit = event.get("limit", decision.ceiling(r))
    if r["value"] is None:
        worth = f"Brak wyceny: {r['reason'][:150]}"
    else:
        worth = (f"Wartość ok. {tc(r['value'])} TC ({tc(r['value_low'])}–{tc(r['value_high'])}), "
                 f"maks. oferta **{tc(limit)} TC**\n"
                 f"Dane do wyceny: {r['confidence']}")
    if event.get("stale"):
        worth += "\n⚠️ Sprawdź bieżący bid na Tibia.com"
    elif decision.caution(r):
        worth += "\n⚠️ " + decision.caution(r)
    if r.get("source_at"):
        worth += f" · odczyt <t:{int(datetime.fromisoformat(r['source_at']).timestamp())}:R>"
    lines = [
        f"{r['level']} level, {skill_text(r)}, {r['world']}", price, worth,
        f"Ocena {r['score']}/100 · charm {tc(r['charm'])} · boss {tc(r['boss'])}",
        transfer_line(r),
        f"Koniec <t:{end}:R> (<t:{end}:f>)",
    ]
    return {"title": f"{title}: {r['name']}"[:256], "url": AUCTION_URL.format(r["id"]),
            "color": color, "description": "\n".join(lines)[:600]}


def deliver(discord, state, events, now):
    """Zapisuje alert jako wysłany dopiero po potwierdzeniu z Discorda."""
    done = 0
    for i in range(0, len(events), PER_MESSAGE):
        chunk = events[i:i + PER_MESSAGE]
        if not discord.send(embeds=[embed(e) for e in chunk]):
            print("Alerty niewysłane, spróbuję w następnym przebiegu")
            break
        state.mark(chunk, now)
        done += len(chunk)
    return done


def notify_daily(discord, state, key, text, now):
    """Wiadomość o problemie: najwyżej raz na 24 godziny."""
    last = state.get(key)
    if last and now - datetime.fromisoformat(last) < timedelta(hours=24):
        return
    if discord.send(content=text):
        state.set(key, now.isoformat())


def scan_safely(store, state, discord, settings, now):
    """True, gdy dane są świeże. Po odmowie dostępu robi przerwę zamiast ponawiać."""
    if state.get("provider") != "exivatrade-v1":
        # A previous block of the official site does not apply to a different source.
        for key in ("blocked_until", "blocked_notified", "fail_notified", "fails"):
            state.set(key, 0)
        state.set("provider", "exivatrade-v1")
    until = state.get("blocked_until")
    if until and now < datetime.fromisoformat(until):
        print(f"Przerwa po odmowie dostępu do {until}")
        return False
    try:
        seen = bazaar_hunter.scan(store)
        state.set("seen_ids", seen)
    except Blocked as e:
        hours = settings["blocked_pause_hours"]
        state.set("blocked_until", (now + timedelta(hours=hours)).isoformat())
        print(f"STOP: {e}")
        notify_daily(discord, state, "blocked_notified",
                     f"⚠️ Exiva Trade odmawia dostępu. Robię {hours} godz. przerwy i nie obchodzę "
                     f"blokady.\n`{e}`"[:1900], now)
        return False
    except (ParseError, requests.RequestException) as e:
        fails = state.get("fails", 0) + 1
        state.set("fails", fails)
        print(f"Błąd przebiegu ({fails}): {e}")
        if fails >= 3:
            notify_daily(discord, state, "fail_notified",
                         f"⚠️ {fails} nieudane przebiegi z rzędu. Ostatni błąd: {e}"[:1900], now)
        return False
    if state.get("blocked_notified") or state.get("fail_notified"):
        discord.send(content="✅ Skaner znów działa.")
    for key in ("blocked_until", "blocked_notified", "fail_notified"):
        state.set(key, None)
    state.set("fails", 0)
    state.set("last_ok", now.isoformat())
    return True


def get_valuator(today):
    """Model uczony raz dziennie i trzymany w cache; w razie awarii wczorajszy."""
    cached = None
    try:
        with open(MODEL_PATH, "rb") as f:
            cached = pickle.load(f)
    except Exception as e:  # brak pliku albo niezgodny format: uczymy od nowa
        print(f"Brak modelu w cache ({type(e).__name__})")
    if cached and not hasattr(cached["valuator"], "axe_bands"):
        cached = None  # pre-Axe weights use a different input matrix
    if cached and cached["day"] == today and "parts" in cached["valuator"].model.__dict__:
        return cached["valuator"]
    try:
        fresh = bazaar_hunter.load_valuator()
    except Exception as e:  # np. uszkodzone archiwum: alerty mają działać dalej
        print(f"Nie udało się nauczyć wyceny: {type(e).__name__}: {e}")
        fresh = None
    if fresh is None:
        return cached["valuator"] if cached else None
    os.makedirs(os.path.dirname(MODEL_PATH), exist_ok=True)
    with open(MODEL_PATH, "wb") as f:
        pickle.dump({"day": today, "valuator": fresh}, f)
    return fresh


def heartbeat(discord, state, settings, rows, now):
    today = now.date().isoformat()
    previous = state.get("daily_summary")
    if not settings["heartbeat"] or previous == today:
        return
    if previous and now.hour < settings["heartbeat_hour_utc"]:
        return
    ranked = [r for r in rows if r["transfer"] != "NIE"]
    lines = [f"📋 **Bazaar Hunter** · {len(rows)} aukcji EK · {sum(r['value'] is not None for r in rows)} wycen",
             f"Exiva Trade · skan <t:{int(now.timestamp())}:f>"]
    for r in ranked[:3]:
        kind = "bid" if r["bid_type"] == "Current Bid" else "minimum"
        lines.append(f"**{r['name']}** · {r['level']} lvl · {skill_text(r)} · "
                     f"CP {tc(r['charm'])} · BP {tc(r['boss'])} · {kind} {tc(r['bid'])} TC\n{transfer_line(r)}")
    if ranked:
        lines.append("Ranking według punktów. Przed zakupem sprawdź transfer i aktualny bid.")
    url = os.environ.get("DASHBOARD_URL", "").strip()
    if url.startswith("https://"):
        lines.append(f"[Otwórz dashboard]({url})")
    if discord.send(content="\n".join(lines)):
        state.set("daily_summary", today)


def update_flips(store, state, settings):
    try:
        import flips
        flips.publish(store, state, settings["blocked_pause_hours"])
    except Exception as exc:
        print(f"::warning::Flipy bez aktualizacji ({type(exc).__name__}). Zachowuję poprzedni skan.")


def collect_market(store, state, settings, now):
    """Dodatkowy zbiór cen nie może zepsuć skanu ani alertów."""
    try:
        collector.collect(store, now)
    except Blocked as e:
        hours = settings["blocked_pause_hours"]
        state.set("blocked_until", (now + timedelta(hours=hours)).isoformat())
        print(f"STOP: {e}")
    except Exception as exc:
        print(f"::warning::Zbiór cen bez aktualizacji ({type(exc).__name__})")


def run(store, discord, settings, now=None, online=True):
    now = now or utcnow()
    state = State(store)
    track_rank_bids = settings["bid_changes"] and settings.get("bid_changes_all_ranked", False)
    if track_rank_bids:
        bid_alerts.seed_previous(state.db, store, state.get("seen_ids"))
    if not scan_safely(store, state, discord, settings, now):
        print("Brak nowego skanu. Zachowuję ostatnie poprawne dane.")
        if online:
            export.failed_attempt(state, now)
        until = state.get("blocked_until")
        if online and (not until or now >= datetime.fromisoformat(until)):
            update_flips(store, state, settings)
        return False
    seen = set(state.get("seen_ids") or [])
    valuator = get_valuator(now.date().isoformat()) if online else None
    profiles = {weapon: bazaar_hunter.ranking(store, valuator, online=False, weapon=weapon, seen=seen)
                for weapon in config.skill_limits()}
    # A dual-skilled EK can appear in both views. Keep one prediction and at
    # most one Discord event per ID, prioritising the configured weapon.
    preferred = profiles[config.WEAPON]
    other = profiles["sword" if config.WEAPON == "axe" else "axe"]
    preferred_ids = {row["id"] for row in preferred}
    rest = [row for row in other if row["id"] not in preferred_ids]
    for row in preferred + rest:
        store.save_prediction(row, now)
    rows = preferred + [r for r in rest if r["id"] in settings["watch_ids"]]
    dashboard = export.build(store, state, profiles["sword"], valuator, True, now, profiles["axe"])
    dashboard["policy"] = dict(decision.POLICY, min_score=settings["min_score"])
    dashboard["status"]["attempt_at"] = now.isoformat()
    dashboard["status"]["skipped_stale"] = getattr(store, "skipped_stale", 0)
    if online:
        portal_quotes.add_exevo(dashboard)
    export.write(dashboard)
    for weapon, offers in profiles.items():
        print(f"Panel {weapon}: {len(offers)} ofert, wyceniono {sum(r['value'] is not None for r in offers)}")
    if online and valuator is None:
        print("::warning::Brak archiwum wycen, publikuję same aukcje")
    heartbeat(discord, state, settings, rows, now)
    alert_now = utcnow()
    events = plan(rows, state.sent(), settings, alert_now)
    if track_rank_bids:
        events = bid_alerts.merge(state.db, rows, events, alert_now)
    for event in events:
        event["limit"] = decision.ceiling(event["row"], settings["budget_tc"])
        event["stale"] = decision.stale(event["row"], alert_now)
    print(f"Alerty do wysłania: {len(events)}")
    done = deliver(discord, state, events, now)
    print(f"Wysłane: {done}")
    if online:
        update_flips(store, state, settings)
        if not state.get("flip_pause") or utcnow() >= datetime.fromisoformat(state.get("flip_pause")):
            collect_market(store, state, settings, utcnow())
        dashboard["collected"] = collector.summary(store)
        dashboard["status"]["blocked_until"] = state.get("blocked_until")
        dashboard["status"]["completed_at"] = utcnow().isoformat()
        export.write(dashboard)
    return done == len(events) and not getattr(discord, "failed", False)


def check(discord):
    """Test konfiguracji. Zwraca True, gdy wszystko działa."""
    results, ok = [], True

    def step(name, func):
        nonlocal ok
        try:
            results.append(f"✅ {name}: {func()}")
        except Exception as e:
            ok = False
            results.append(f"❌ {name}: {type(e).__name__}: {e}"[:400])

    client = Client()

    def listing():
        rows = Feed().listings()
        return f"{len(rows)} ofert przed weryfikacją profesji"

    def archive():
        subprocess.run(["git", "ls-remote", "--exit-code", config.ARCHIVE_REPO, "data"],
                       check=True, capture_output=True, timeout=60)
        return "dostępne"

    step("Exiva Trade", listing)
    step("TibiaData (światy)", lambda: f"{len(client.worlds())} światów")
    step("Archiwum sprzedaży", archive)
    text = "🔧 Test Bazaar Hunter\n" + "\n".join(results)
    print(text)
    delivered = discord.send(content=text[:1900])
    return ok and delivered


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "run"
    if mode not in ("run", "test"):
        sys.exit("Użycie: python monitor.py run|test")
    settings = load_settings()
    enabled = settings.get("enabled", True)
    url = os.environ.get("DISCORD_WEBHOOK_URL", "").strip()
    if not url.startswith("https://"):
        print("::warning::Brak DISCORD_WEBHOOK_URL. Panel zaktualizuje się niezależnie.")
        url = ""
    discord = Discord(url)
    if mode == "test":
        sys.exit(0 if check(discord) else 1)
    if not enabled:
        print("Alerty na Discordzie są wyłączone w alerts.json")
        discord = Muted("")
    ok = run(Store(config.DB_PATH), discord, settings)
    sys.exit(0 if ok and (url or not enabled) else 1)


if __name__ == "__main__":
    main()
