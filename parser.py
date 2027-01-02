"""Parsery HTML stron Char Bazaar. Brakująca informacja = None, nigdy zgadywane 0."""

import re
from datetime import datetime, timedelta, timezone

from bs4 import BeautifulSoup


class ParseError(Exception):
    """Strona nie wygląda tak, jak oczekujemy (zmiana układu, przerwa, blokada)."""


def _text(tag):
    return " ".join(tag.get_text(" ", strip=True).split()) if tag else ""


def _int(value):
    m = re.search(r"-?\d[\d,]*", value or "")
    return int(m.group().replace(",", "")) if m else None


def _date(value):
    """'Aug 15 2023, 10:05 CEST' -> ISO 8601 UTC."""
    m = re.search(r"(\w{3} \d{1,2} \d{4}), (\d\d:\d\d)(?::\d\d)? (CES?T)", value or "")
    if not m:
        return None
    local = datetime.strptime(f"{m[1]} {m[2]}", "%b %d %Y %H:%M")
    offset = timedelta(hours=2 if m[3] == "CEST" else 1)
    return (local - offset).replace(tzinfo=timezone.utc).isoformat()


def _header(box):
    """Wspólny nagłówek aukcji: lista i strona szczegółów."""
    name_tag = box.select_one(".AuctionCharacterName")
    head = _text(box.select_one(".AuctionHeader"))
    m = re.search(r"Level: (\d+) \| Vocation: ([A-Za-z ]+?) \| (\w+) \| World: (\w+)", head)
    if not name_tag or not m:
        raise ParseError("Nie rozpoznano nagłówka aukcji")
    a = {"name": _text(name_tag), "level": int(m[1]), "vocation": m[2].strip(),
         "sex": m[3], "world": m[4]}

    link = name_tag.select_one("a[href*=auctionid]")
    found = re.search(r"auctionid=(\d+)", link["href"]) if link else None
    a["auction_id"] = int(found[1]) if found else None

    a.update(start=None, end=None, bid=None, bid_type=None)
    for label in box.select(".ShortAuctionDataLabel"):
        key = _text(label).rstrip(":")
        value = label.find_next_sibling(class_="ShortAuctionDataValue")
        if key == "Auction Start":
            a["start"] = _date(_text(value))
        elif key == "Auction End":
            a["end"] = _date(_text(value))
        elif key in ("Minimum Bid", "Current Bid", "Winning Bid"):
            a["bid_type"], a["bid"] = key, _int(_text(value))

    timer = box.select_one(".AuctionTimer[data-timestamp]")
    if timer:  # dokładniejsze niż tekst daty
        a["end"] = datetime.fromtimestamp(int(timer["data-timestamp"]), timezone.utc).isoformat()
    if a["end"]:  # lista i strona aukcji muszą dawać identyczny zapis (co do minuty)
        a["end"] = datetime.fromisoformat(a["end"]).replace(second=0).isoformat()
    a["status"] = _text(box.select_one(".AuctionInfo")) or "in progress"
    a["highlights"] = [_text(e) for e in box.select(".SpecialCharacterFeatures .Entry")]
    return a


def parse_list(html):
    """Zwraca (aukcje, liczba_stron, liczba_wyników)."""
    soup = BeautifulSoup(html, "html.parser")
    total = re.search(r"Results:\s*([\d,]+)", _text(soup))
    boxes = soup.select("div.Auction")
    if not total:
        raise ParseError("Brak licznika 'Results:' - to nie jest lista aukcji")
    results = _int(total[1])
    if results and not boxes:
        raise ParseError("Są wyniki, ale nie znaleziono żadnej aukcji")
    auctions = [_header(b) for b in boxes]
    if any(a["auction_id"] is None for a in auctions):
        raise ParseError("Aukcja na liście bez identyfikatora")
    pages = [int(p) for p in re.findall(r"currentpage=(\d+)", html)]
    return auctions, max(pages, default=1), results


def _blocks(soup):
    out = {}
    for block in soup.select("div.CharacterDetailsBlock"):
        title = _text(block.select_one(".CaptionContainer .Text"))
        if title:
            out[title] = block
    return out


def _rows(block):
    """Wiersze danych tabel TableContent, bez nagłówków i stopek '(N more entries)'."""
    for table in block.select("table.TableContent"):
        header = []
        for tr in table.find_all("tr"):
            if tr.find_parent("table") is not table:
                continue
            cells = tr.find_all("td", recursive=False)
            classes = tr.get("class") or []
            if "LabelH" in classes:
                header = [_text(c) for c in cells]
            elif "IndicateMoreEntries" not in classes and cells:
                yield header, cells


def _more(block):
    """Ile wpisów strona ukryła: '(31 more entries)' -> 31."""
    found = re.search(r"\((\d[\d,]*) more entr", _text(block)) if block else None
    return _int(found[1]) if found else 0


def _tier_sum(box):
    """Suma tierów przedmiotów wyróżnionych na aukcji (maks. 4 ikony)."""
    icons = box.select(".AuctionItemsViewBox .CVIcon[title]")
    if not icons:
        return None
    return sum(int(t) for i in icons for t in re.findall(r"\(tier (\d+)\)", i["title"], re.I))


def _general(block):
    info, skills = {}, {}
    for tr in block.find_all("tr"):
        label = tr.select_one("td > span")
        value = tr.select_one("td > div")
        cells = tr.find_all("td", recursive=False)
        if label and value and len(cells) == 1:
            info[_text(label).rstrip(":")] = _text(value)
        elif len(cells) == 3 and "%" in _text(cells[2]) and _text(cells[1]).isdigit():
            skills[_text(cells[0])] = int(_text(cells[1]))
    return info, skills


def _yes_no(cell):
    img = cell.find("img")
    src = img.get("src", "") if img else ""
    if "icon_yes" in src:
        return True
    if "icon_no" in src:
        return False
    return None


def parse_details(html):
    soup = BeautifulSoup(html, "html.parser")
    box = soup.select_one("div.Auction")
    if not box:
        raise ParseError("Brak bloku aukcji (aukcja usunięta lub inna strona)")
    blocks = _blocks(soup)
    if "General" not in blocks:
        raise ParseError("Brak sekcji General")
    info, skills = _general(blocks["General"])

    def num(label):
        return _int(info.get(label))

    spent, free = num("Spent Charm Points"), num("Available Charm Points")
    d = {
        "skills": skills,
        "sword": skills.get("Sword Fighting"), "axe": skills.get("Axe Fighting"),
        "charm_spent": spent,
        "charm_available": free,
        "charm_total": spent + free if spent is not None and free is not None else None,
        "boss_points": num("Boss Points"),
        "animus_masteries": num("Animus Masteries unlocked"),
        "bonus_promotion_points": num("Bonus Promotion Points"),
        "world_transfer": info.get("Regular World Transfer"),
        "charms": None, "gems": None, "fragments": None, "proficiencies": None,
        "quest_lines": None,
        "missing": [],
        "v": 2,
        "magic": skills.get("Magic Level"),
        "shielding": skills.get("Shielding"),
        "mounts": num("Mounts"),
        "outfits": num("Outfits"),
        "achievement_points": num("Achievement Points"),
        "prey_slots": num("Permanent Prey Slots"),
        "charm_expansion": {"yes": True, "no": False}.get(info.get("Charm Expansion")),
        "weekly_expansion": {"yes": True, "no": False}.get(
            info.get("Permanent Weekly Task Expansion")),
        "tier_sum": _tier_sum(box),
        # listy na stronie bywają ucięte; tu liczba ukrytych wpisów
        "hidden": {key: _more(blocks.get(title)) for key, title in (
            ("gems", "Revealed Gems"), ("proficiencies", "Proficiencies"),
            ("quest_lines", "Completed Quest Lines"))},
    }

    if "Charms" in blocks:
        d["charms"] = []
        for header, cells in _rows(blocks["Charms"]):
            row = dict(zip(header, (_text(c) for c in cells)))
            if row.get("Charm Name"):
                d["charms"].append({"name": row["Charm Name"], "type": row.get("Type"),
                                    "grade": _int(row.get("Grade")), "cost": _int(row.get("Costs"))})

    if "Revealed Gems" in blocks:
        d["gems"] = []
        for _, cells in _rows(blocks["Revealed Gems"]):
            gem = cells[0].select_one("div.Gem[title]")
            if gem:
                mods = [s.get_text("; ", strip=True) for c in cells[1:] for s in c.select("span")]
                d["gems"].append({"gem": gem["title"], "mods": mods})

    if "Fragment Progress" in blocks:
        d["fragments"] = []
        for header, cells in _rows(blocks["Fragment Progress"]):
            values = [_text(c) for c in cells]
            if len(values) >= 2 and re.fullmatch(r"I{1,3}|IV", values[0]):
                kind = "supreme" if any("Supreme" in h for h in header) else "basic"
                d["fragments"].append({"kind": kind, "grade": values[0], "mod": values[1]})

    if "Proficiencies" in blocks:
        found = []
        for _, cells in _rows(blocks["Proficiencies"]):
            if len(cells) < 4:
                continue
            level = re.fullmatch(r"(\d+)\s*/\s*(\d+)", _text(cells[1]))
            if level:
                found.append({"weapon": _text(cells[0]), "level": int(level[1]),
                              "max_level": int(level[2]), "progress": _int(_text(cells[2])),
                              "mastery": _yes_no(cells[3])})
        # sekcja z treścią, której nie umiemy odczytać, to brak danych, nie "zero"
        if found or "no proficienc" in _text(blocks["Proficiencies"]).lower():
            d["proficiencies"] = found

    if "Completed Quest Lines" in blocks:
        d["quest_lines"] = [_text(c[0]) for _, c in _rows(blocks["Completed Quest Lines"])]

    for key in ("sword", "charm_total", "boss_points", "world_transfer", "charms",
                "gems", "proficiencies"):
        if d[key] is None:
            d["missing"].append(key)
    return _header(box), d
