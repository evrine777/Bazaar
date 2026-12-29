"""Historyczne aukcje z publicznego archiwum: transakcje osobno od ofert.

Transakcja = aukcja zakończona z licytacją, nieanulowana (cena = Winning Bid).
Oferta = aukcja zakończona bez chętnych (cena = żądane minimum). Ofert NIE używa się do wyceny.

Źródło: gałąź "data" repozytorium tibiagram (dane zbierane przez osobę trzecią,
bez pliku licencji - na własny, lokalny użytek). Wymaga git i pyarrow.
"""

import glob
import json
import os
import subprocess

import config
import features
from store import now

MIN_TRAIN_LEVEL = 300


def update_archive():
    git = ["git", "-C", config.ARCHIVE_DIR]
    if not os.path.isdir(os.path.join(config.ARCHIVE_DIR, ".git")):
        subprocess.run(["git", "clone", "-q", "--depth", "1", "-b", "data",
                        config.ARCHIVE_REPO, config.ARCHIVE_DIR], check=True)
    else:  # gałąź jest przepisywana, więc pull nie wystarcza
        subprocess.run(git + ["fetch", "-q", "--depth", "1", "origin", "data"], check=True)
        subprocess.run(git + ["reset", "-q", "--hard", "FETCH_HEAD"], check=True)


def own(store, known):
    """Sprzedaże zapisane przez nasz skaner, których nie ma w archiwum (`known`: jego ID).

    Archiwum bywa spóźnione, a ceny się zmieniają (np. po aktualizacji gemów), więc
    wycena uczy się też z wyników aukcji, które sami śledziliśmy.
    """
    out = []
    for r in store.rows("final=1 AND status='finished' AND bid_type='Winning Bid' "
                        "AND details IS NOT NULL"):
        if r["auction_id"] in known or not r["bid"]:
            continue
        item = features.from_scan(r["level"], r["world"], json.loads(r["details"]))
        # Bez pełnego opisu postaci taka sprzedaż myliłaby model.
        if any(item[k] is None for k in ("sword", "charm", "boss", "greater_gems")):
            continue
        item.update(id=r["auction_id"], name=r["name"], end=r["end"][:10], price=r["bid"])
        out.append(item)
    return out


def load(path=None):
    """Zwraca (transakcje, oferty_niesprzedane) dla Knightów."""
    import pyarrow.parquet as pq

    columns = ["auction_id", "character_name", "vocation", "level", "world", "auction_end",
               "bid_value", "has_been_bidded", "cancelled", "live", "quest_keys", "details",
               "scraped_at"]
    stamp = now()
    sold, unsold = [], []
    pattern = os.path.join(path or config.ARCHIVE_DIR, "auctions", "*.parquet")
    for file in sorted(glob.glob(pattern)):
        for r in pq.read_table(file, columns=columns).to_pylist():
            if ("Knight" not in r["vocation"] or r["level"] < MIN_TRAIN_LEVEL or r["cancelled"]
                    or r["live"] or not r["details"] or not r["bid_value"]
                    or r["auction_end"] >= stamp or r["scraped_at"] < r["auction_end"]):
                continue
            item = features.from_archive(r, json.loads(r["details"]))
            item.update(id=r["auction_id"], name=r["character_name"],
                        end=r["auction_end"][:10], price=r["bid_value"])
            (sold if r["has_been_bidded"] else unsold).append(item)
    sold.sort(key=lambda x: (x["end"], x["id"]))
    return sold, unsold
