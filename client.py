"""Grzeczny klient HTTP: robots.txt, odstępy, stop przy blokadzie. Niczego nie obchodzi."""

import time
from urllib.parse import urlencode
from urllib.robotparser import RobotFileParser

import requests

import config

BASE = "https://www.tibia.com/charactertrade/"
WORLDS_URL = "https://api.tibiadata.com/v4/worlds"


class Blocked(Exception):
    """Serwis odmówił dostępu. Kończymy przebieg, nie próbujemy inaczej."""


class Client:
    def __init__(self):
        self.session = requests.Session()
        self.session.headers["User-Agent"] = config.USER_AGENT
        self.last = 0.0
        self.robots = None

    def _get(self, url, retry=True):
        time.sleep(max(0, config.DELAY_SECONDS - (time.monotonic() - self.last)))
        response = self.session.get(url, timeout=30)
        self.last = time.monotonic()
        if response.status_code == 429:
            wait = response.headers.get("Retry-After", "")
            wait = int(wait) if wait.isdigit() else 60
            if retry and wait <= 300:
                print(f"429: czekam {wait} s")
                time.sleep(wait)
                return self._get(url, retry=False)
            raise Blocked(f"429 Too Many Requests: {url}")
        if response.status_code == 403 or response.headers.get("cf-mitigated") == "challenge":
            raise Blocked(f"HTTP {response.status_code} (ochrona przed botami): {url}")
        return response

    def check_robots(self, url):
        if self.robots is None:
            r = self._get("https://www.tibia.com/robots.txt")
            if r.status_code >= 500 or r.status_code == 401:
                raise Blocked(f"Nie można odczytać robots.txt (HTTP {r.status_code})")
            parser = RobotFileParser()
            parser.parse(r.text.splitlines() if r.status_code == 200 else [])
            self.robots = parser
        if not self.robots.can_fetch(config.USER_AGENT, url):
            raise Blocked(f"robots.txt zabrania: {url}")

    def page(self, url):
        self.check_robots(url)
        r = self._get(url)
        r.raise_for_status()
        return r.text

    def list_page(self, page):
        query = {"subtopic": "currentcharactertrades",
                 "filter_profession": config.VOCATION_FILTER,
                 "filter_levelrangefrom": config.LEVEL_FROM,
                 "filter_levelrangeto": config.LEVEL_TO,
                 "order_column": 101, "order_direction": 1, "currentpage": page}
        if config.MIN_SWORD:
            query.update(filter_skillid=8, filter_skillrangefrom=config.MIN_SWORD)
        return self.page(f"{BASE}?{urlencode(query)}")

    def auction_page(self, auction_id):
        query = {"subtopic": "currentcharactertrades", "page": "details",
                 "auctionid": auction_id}
        return self.page(f"{BASE}?{urlencode(query)}")

    def worlds(self):
        """Dane o światach z publicznego API TibiaData (nie z pamięci, nie na sztywno)."""
        r = self._get(WORLDS_URL)
        r.raise_for_status()
        return {w["name"]: w for w in r.json()["worlds"]["regular_worlds"]}
