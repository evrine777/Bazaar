"""Optional, cached public character details. Never infer prices or bids from this mirror."""
import re
from urllib.robotparser import RobotFileParser

import requests
from bs4 import BeautifulSoup, SoupStrainer

import config
from client import Blocked, Client
from parser import ParseError
from transfer import parse_window

BASE = "https://tibia-wiki.com"
VERSION = 2


def text(node):
    return " ".join(node.get_text(" ", strip=True).split()) if node else ""


def parse(html, row):
    body = BeautifulSoup(html, "html.parser", parse_only=SoupStrainer("main")).main
    if not body or text(body.h1).casefold() != row["name"].casefold():
        raise ParseError("Niezgodna nazwa postaci")
    heads = body.select(":scope > .rounded-top")
    if not heads or not re.search(r"auction\s*#" + str(int(row["auction_id"])) + r"\b", text(heads[0]), re.I):
        raise ParseError("Niezgodny numer aukcji")
    facts = {}
    for th in body.select("tr > th[scope=row]"):
        facts[text(th).casefold()] = text(th.find_next_sibling("td"))
    if facts.get("world", "").casefold() != row["world"].casefold() or facts.get("level", "").replace(",","") != str(row["level"]):
        raise ParseError("Niezgodny świat lub poziom")
    out = {}
    raw = facts.get("regular world transfer")
    if parse_window(raw)[0] != "unknown":
        out["world_transfer"] = raw
    for name, key in [("permanent prey slots", "prey_slots"), ("prey wildcards", "prey_wildcards"),
                      ("bonus promotion points", "bonus_promotion_points"), ("boss points", "boss_points"),
                      ("animus masteries unlocked", "animus_masteries"), ("achievement points", "achievement_points")]:
        n = facts.get(name, "").replace(",", "")
        if n.isdigit():
            out[key] = int(n)
    for name, key in [("charm expansion", "charm_expansion"),
                      ("permanent weekly task expansion", "weekly_expansion")]:
        flag = facts.get(name, "").casefold()
        if flag in ("yes", "no"):
            out[key] = flag == "yes"
    mo = re.fullmatch(r"(\d+)\s*/\s*(\d+)", facts.get("mounts / outfits", ""))
    if mo:
        out.update(mounts=int(mo[1]), outfits=int(mo[2]))
    cp = re.fullmatch(r"([\d,]+) free, ([\d,]+) spent", facts.get("charm points", ""))
    if cp:
        free, spent = (int(z.replace(",", "")) for z in cp.groups())
        out.update(charm_spent=spent, charm_available=free, charm_total=spent + free)
    sections = {}
    for head in heads:
        match = re.fullmatch(r"(.+?) \(([\d,]+)\)", text(head))
        if not match:
            continue
        name, n = match[1].casefold(), int(match[2].replace(",", ""))
        sections[match[1]] = n
        part = head.find_next_sibling("div")
        if not part:
            continue
        if name == "completed quest lines":
            quests = [text(x) for x in part.select(".entity-chip") if text(x)]
            if len(quests) == n:
                out["quest_lines"] = quests
        elif name == "charms":
            charms = []
            for chip in part.select(".entity-chip"):
                m = re.match(r"(.+?) (Major|Minor) grade (\d+)", text(chip), re.I)
                if m:
                    charms.append(dict(name=m[1], type=m[2], grade=int(m[3])))
            if len(charms) == n:
                out["charms"] = charms
        elif name == "revealed gems":
            gems = []
            for gem in part.select(".bazaar-gem"):
                box = gem.parent
                label = text(box.select_one(".entity-link-text"))
                if not label:
                    continue
                mods = [text(mod.find_next_sibling("span")) for mod in box.select(".bazaar-mod")]
                gems.append({"gem":label, "mods":[x for x in mods if x]})
            if len(gems) == n:
                out["gems"] = gems
        elif name == "proficiencies":
            weapons = []
            for tr in part.select("tbody tr"):
                cells = [text(td) for td in tr.find_all("td")]
                if len(cells) != 4 or cells[3].casefold() not in ("yes", "no"):
                    continue
                m = re.fullmatch(r"(\d+)\s*/\s*(\d+)", cells[1])
                if m and cells[0]:
                    weapons.append(dict(weapon=cells[0],level=int(m[1]),max_level=int(m[2]),
                                        mastery=cells[3].casefold()=="yes"))
            if len(weapons) == n:
                out["proficiencies"] = weapons
    if sections:
        out["sections"] = sections
    return out


class Wiki(Client):
    def get_details(self, row):
        url = f"{BASE}/en/CharacterBazaar/{int(row['auction_id'])}"
        if self.robots is None:
            r = self._get(BASE + "/robots.txt", retry=False)
            if r.status_code != 404:
                r.raise_for_status()
            self.robots = RobotFileParser()
            self.robots.parse(r.text.splitlines() if r.ok else [])
        if not self.robots.can_fetch(config.USER_AGENT, url):
            raise Blocked("Dostęp do opisu niedozwolony")
        r = self._get(url, retry=False)
        r.raise_for_status()
        return parse(r.content.decode("utf-8"), row)


def enrich(records, now, wiki=None):
    """Cache per auction ID. Unavailable details never interrupt the primary feed."""
    client = wiki or Wiki()
    calls = errors = 0
    for row, d in records:
        if d.get("details_version") == VERSION and d.get("world_transfer"):
            continue
        if calls >= config.MAX_DETAILS_PER_RUN or errors >= 3:
            break
        calls += 1
        try:
            fields = client.get_details(row)
            d.update(fields)
            d.update(details_version=VERSION, wiki_at=now.isoformat(timespec="seconds"))
            d["missing"] = [k for k in (d.get("weapon", "sword"), "charm_total", "boss_points") if d.get(k) is None]
            errors = 0
        except Blocked:
            print("Tibia-Wiki odmawia dostępu. Kończę pobieranie opisów.")
            break
        except (requests.RequestException, ParseError, UnicodeError, ValueError, AttributeError) as e:
            # New auctions may reach the catalogue later. A 404 only affects this ID.
            status = getattr(getattr(e, "response", None), "status_code", None)
            if status in (401, 403, 429):
                break
            errors = 0 if status in (404, 410) else errors + 1
            print(f"Opis {row['auction_id']} niedostępny ({status or type(e).__name__})")
    known = sum(bool(d.get("world_transfer")) for _,d in records)
    print(f"Tibia-Wiki: terminy transferu {known}/{len(records)}, zapytania o opisy {calls}")
