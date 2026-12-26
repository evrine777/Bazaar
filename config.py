"""Ustawienia. Kryteria wyszukiwania i budżet są w settings.json, reszta tutaj."""

import json
import os


def _load():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "settings.json")
    if not os.path.exists(path):
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except ValueError as e:
        raise SystemExit(f"settings.json ma błąd składni: {e}")


_SETTINGS = _load()

# --- cel zakupu ---
TARGET_WORLD = str(_SETTINGS.get("target_world", "Celesta"))
BUDGET_TC = _SETTINGS.get("budget_tc")   # None = bez limitu (bid + transfer)
WATCH_IDS = [int(i) for i in _SETTINGS.get("watch_ids", [])]

# --- filtr po stronie tibia.com (mniej zapytań). Celowo szerszy niż preferencje. ---
VOCATION_FILTER = 3          # 3 = Knight (obejmuje Elite Knight)
LEVEL_FROM = int(_SETTINGS.get("level_from", 700))
LEVEL_TO = int(_SETTINGS.get("level_to", 1000))
MIN_SWORD = int(_SETTINGS.get("min_sword", 123))   # 0 = bez filtra po sword

# Preferencje, wagi oceny i koszty są w weights.json

# --- sieć ---
USER_AGENT = "BazaarHunter/0.1 (personal non-commercial auction monitor)"
DELAY_SECONDS = 3.0          # tibia.com: szacunkowo ok. 20 zapytań / 30 s (obserwacja z innego projektu)
MAX_LIST_PAGES = 40
MAX_DETAILS_PER_RUN = 40
DETAILS_REFRESH_HOURS = 24   # jak często odświeżać szczegóły trwającej aukcji
MAX_FINALIZE_PER_RUN = 20

DB_PATH = "bazaar.db"
ARCHIVE_REPO = "https://github.com/humbertogontijo/tibiagram"  # gałąź "data": zakończone aukcje
ARCHIVE_DIR = "archive"
