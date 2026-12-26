"""Mediany sprzedaży z Exiva Trade (dane CC BY 4.0) jako niezależny punkt odniesienia.

Mediana obejmuje wszystkich Elite Knightów z przedziału 100 level, bez względu na
skille, więc NIE jest wyceną konkretnej postaci.
"""

import datetime as dt
import re
from urllib.robotparser import RobotFileParser

import requests
from bs4 import BeautifulSoup

import config

URL = "https://exivatrade.com/en/prices/knight-level-{}-{}.html"
# Odczytane 2026-12-24 (strona datowana 2026-12-23); używane tylko, gdy pobranie się nie uda.
SNAPSHOT_DATE = "2026-12-23"
SNAPSHOT = {700: (11001, 4358), 800: (17000, 2878), 900: (25101, 1683)}


def parse(html, low):
    """Wiersz 'level 800–899 | 17,000 TC | 11,000 – 29,000 | 2,878' albo None."""
    for tr in BeautifulSoup(html, "html.parser").select("tr"):
        cells = [" ".join(td.get_text(" ", strip=True).split()) for td in tr.find_all(["td", "th"])]
        if len(cells) >= 4 and re.search(rf"\b{low}\s*[–-]\s*{low + 99}\b", cells[0]):
            median = re.search(r"([\d,]+)\s*TC", cells[1])
            count = re.fullmatch(r"[\d,]+", cells[3])
            if median and count:
                return int(median[1].replace(",", "")), int(cells[3].replace(",", ""))
    return None


def reference(level, fetch=True, cache={}):
    low = level // 100 * 100
    if low in cache:
        return cache[low]
    result = None
    if fetch:
        url = URL.format(low, low + 99)
        headers = {"User-Agent": config.USER_AGENT}
        try:
            robots = requests.get("https://exivatrade.com/robots.txt", headers=headers, timeout=20)
            rules = RobotFileParser()
            rules.parse(robots.text.splitlines() if robots.status_code == 200 else [])
            if robots.status_code in (200, 404) and rules.can_fetch(config.USER_AGENT, url):
                page = requests.get(url, headers=headers, timeout=20)
                found = parse(page.text, low) if page.status_code == 200 else None
                if found:
                    result = {"median": found[0], "n": found[1],
                              "as_of": dt.date.today().isoformat()}
        except requests.RequestException:
            pass
    age = (dt.date.today() - dt.date.fromisoformat(SNAPSHOT_DATE)).days
    if result is None and low in SNAPSHOT and age <= 60:
        median, n = SNAPSHOT[low]
        result = {"median": median, "n": n, "as_of": SNAPSHOT_DATE + " (kopia)"}
    cache[low] = result
    return result
