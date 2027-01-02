"""Public quotes for display only. The scorer, valuator and Discord never use them."""
import re
import time
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.robotparser import RobotFileParser

import requests
from bs4 import BeautifulSoup

import config

EXEVO = "https://www.exevopan.com/"
CLASSES = ("fair", "cheap", "arbitrage", "expensive", "uncertain")


def positive(n):
    return n if type(n) is int and n > 0 else None


def exiva_quote(item):
    """Use only the public fields for this auction, never all-knight medians."""
    result = {}
    locked = item.get("locked")
    if locked is True:
        result["access"] = {"cadastro": "account", "pago": "plan"}.get(item.get("chave")
                            if isinstance(item.get("chave"), str) else "", "locked")
        low, high = map(item.get, ("faixa_de_tc", "faixa_ate_tc"))
    elif locked is False or locked is None:
        amount = positive(item.get("predicted_fair_tc"))
        if amount:
            result["tc"] = amount
        low, high = map(item.get, ("predicted_floor_tc", "predicted_ceiling_tc"))
    else:
        return {}
    if positive(low) and positive(high) and low < high:
        result.update(low=low, high=high)
    label = item.get("classification")
    if label in CLASSES:
        result["label"] = label
    try:
        valued = datetime.fromisoformat(item.get("valued_at"))
        if valued.tzinfo:
            result["at"] = valued.astimezone(timezone.utc).isoformat(timespec="seconds")
    except (TypeError, ValueError, OverflowError):
        pass
    return result


def exevo_cards(html):
    """Read visible Estimated price only, paired with the official link in the same card."""
    doc = BeautifulSoup(html, "html.parser")
    result = {}
    for card in doc.select("article"):
        ids = set()
        for link in card.select("a[href]"):
            href = urlsplit(link["href"])
            if href.hostname not in ("www.tibia.com", "tibia.com") or not href.path.startswith("/charactertrade/"):
                continue
            ids.update(parse_qs(href.query).get("auctionid", []))
        if len(ids) != 1:
            continue
        aid = ids.pop()
        if not re.fullmatch(r"[1-9]\d{0,11}", aid):
            continue
        labels = list(card.stripped_strings)
        for i, label in enumerate(labels):
            if label.rstrip(":").strip().lower() != "estimated price":
                continue
            following = labels[i+1:i+4]
            if not following:
                break
            if re.match(r"exclusive for exevo pro\b", " ".join(following), re.I):
                result[int(aid)] = {"access": "pro"}
            elif re.fullmatch(r"(?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,8})(?: TC)?", following[0]):
                result[int(aid)] = {"tc": int(following[0].removesuffix(" TC").replace(",", ""))}
            break
    return result, bool(doc.select_one('button[aria-label="Go to next page"]:not([disabled])'))


def fetch_exevo(ids, get=requests.get, weapon="sword"):
    """One filtered list per page. Stop on any denial or unexpected markup."""
    result = {}
    options = dict(headers={"User-Agent": config.USER_AGENT, "Accept-Language": "en"},
                   timeout=(4, 8), allow_redirects=False)
    robots = get(EXEVO + "robots.txt", **options)
    if robots.status_code not in (200, 404):
        print(f"Exevo Pan: robots.txt HTTP {robots.status_code}")
        return result
    rules = RobotFileParser()
    rules.parse(robots.text.splitlines() if robots.status_code == 200 else [])
    params = dict(vocation=1, skillKey=weapon, minLevel=config.LEVEL_FROM,
                  minSkill=config.skill_limits()[weapon], maxLevel=config.LEVEL_TO)
    previous = set()
    for page in range(1, 5):
        if page > 1:
            params["currentPage"] = page
            time.sleep(2)
        url = EXEVO + "?" + urlencode(params)
        if not rules.can_fetch(config.USER_AGENT, url):
            print("Exevo Pan: brak zgody w robots.txt")
            break
        response = get(url, **options)
        if response.status_code != 200:
            print(f"Exevo Pan: lista HTTP {response.status_code}")
            break
        cards, more = exevo_cards(response.text)
        if not cards.keys() - previous:
            print(f"Exevo Pan: brak nowych kart z wycenami w HTML na stronie {page}")
            break
        previous.update(cards)
        for aid in ids & cards.keys():
            result[aid] = {**cards[aid], "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        if not more or ids <= result.keys() or not ids.intersection(cards):
            break
    return result


def add_exevo(dashboard, fetch=fetch_exevo):
    auctions = dashboard["auctions"] + dashboard.get("axe_auctions", [])
    if not auctions:
        return
    try:
        # Only one request sequence when the portal declines access or has no prices.
        first = config.WEAPON if "axe_auctions" in dashboard else "sword"
        groups = {"sword": dashboard["auctions"], "axe": dashboard.get("axe_auctions", [])}
        quotes = {}
        for weapon in (first, "sword" if first == "axe" else "axe"):
            ids = {a["id"] for a in groups[weapon]} - quotes.keys()
            if ids:
                found = fetch(ids, weapon=weapon) if weapon == "axe" else fetch(ids)
                quotes.update(found)
                if not found:
                    break
        for row in auctions:
            row["exevo_quote"] = quotes.get(row["id"], {})
        count = sum("tc" in q for q in quotes.values())
        print(f"Exevo Pan: {count} kwot, {len(quotes)-count} Pro, {len(auctions)-len(quotes)} bez odczytu")
    except Exception as exc:
        # Never let an optional comparison block the core scan, history or alerts.
        print(f"Exevo Pan: pomijam odczyt ({type(exc).__name__})")
