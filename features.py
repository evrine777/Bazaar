"""Cechy postaci liczone identycznie z archiwum sprzedaży i ze strony aukcji.

Strona aukcji ucina długie listy, dlatego cechy z archiwum przycinamy tak samo:
mastery z pierwszych 11 broni, greater gems maks. 40.
"""

PROF_PAGE = 11
GEM_CAP = 40

# Kolejność ma znaczenie: tak model widzi kolumny. Questów tu nie ma: w archiwum
# często ich brakuje albo są ucięte, więc nie da się ich porównać ze stroną aukcji.
FEATURES = ["level", "sword", "axe", "magic", "shielding", "charm", "boss", "promotion", "animus",
            "mounts", "outfits", "achievements", "charm_expansion", "prey_slots",
            "weekly_expansion", "gems", "greater_gems", "fragments",
            "proficiencies", "mastery", "tier_sum", "store_items", "store_outfits", "store_mounts"]
STORE = {"store_items": "Store items", "store_outfits": "Store outfits", "store_mounts": "Store mounts"}

FRAGMENT_POINTS = {"I": 0, "II": 1, "III": 2, "IV": 3}


def _add(a, b):
    return None if a is None or b is None else a + b


def _flag(value):
    return None if value is None else int(bool(value))


def from_archive(row, d):
    """row: wiersz parquet, d: rozkodowane row['details']."""
    g = d.get("general") or {}
    s = d.get("skills") or {}
    gems = d.get("gems") or []
    profs = list((d.get("proficiencies") or {}).values())
    fragments = d.get("fragments") or {}
    featured = d.get("featured_items") or []

    def skill(name):
        return s[name][0] if name in s else None

    return {
        "level": row["level"], "sword": skill("sword_fighting"), "axe": skill("axe_fighting"), "magic": skill("magic_level"),
        "shielding": skill("shielding"),
        "charm": _add(g.get("spent_charm_points"), g.get("available_charm_points")),
        "boss": g.get("boss_points"), "promotion": g.get("bonus_promotion_points"),
        "animus": g.get("animus_masteries_unlocked"), "mounts": g.get("mounts"),
        "outfits": g.get("outfits"),
        "achievements": g.get("achievement_points") or None,  # 0 = scraper nie zebrał
        "charm_expansion": _flag(g.get("charm_expansion")),
        "prey_slots": g.get("permanent_prey_slots"),
        "weekly_expansion": _flag(g.get("permanent_weekly_task_expansion")),
        "quests": len(row.get("quest_keys") or []) or None,
        "gems": len(gems),
        "greater_gems": min(sum(x[0].startswith("Greater") for x in gems), GEM_CAP),
        "fragments": sum(FRAGMENT_POINTS.get(x[0], 0) for v in fragments.values() for x in v),
        "proficiencies": len(profs),
        "mastery": sum(bool(v[3]) for v in profs[:PROF_PAGE]),
        "tier_sum": sum(int(x.split(":t")[1]) for x in featured if ":t" in x),
        "store_items": len(d.get("store_items") or {}),
        "store_outfits": len(d.get("store_outfit_slugs") or []),
        "store_mounts": len(d.get("store_mount_ids") or []),
        "world": row["world"],
    }


def from_scan(level, world, d):
    """d: słownik z parser.parse_details."""
    hidden = d.get("hidden") or {}

    def total(key):
        return None if d.get(key) is None else len(d[key]) + hidden.get(key, 0)

    gems, profs, fragments = d.get("gems"), d.get("proficiencies"), d.get("fragments")
    # Liczby z nagłówków sekcji opisu aukcji. Bez opisu nie wiadomo, a nie "zero".
    sections = d.get("sections")
    store = {key: None if not sections else sections.get(title, 0) for key, title in STORE.items()}
    return {
        **store,
        "level": level, "sword": d.get("sword"), "axe": d.get("axe"), "magic": d.get("magic"),
        "shielding": d.get("shielding"), "charm": d.get("charm_total"),
        "boss": d.get("boss_points"), "promotion": d.get("bonus_promotion_points"),
        "animus": d.get("animus_masteries"), "mounts": d.get("mounts"),
        "outfits": d.get("outfits"), "achievements": d.get("achievement_points"),
        "charm_expansion": _flag(d.get("charm_expansion")), "prey_slots": d.get("prey_slots"),
        "weekly_expansion": _flag(d.get("weekly_expansion")), "quests": total("quest_lines"),
        "gems": total("gems"),
        "greater_gems": None if gems is None
        else min(sum(x["gem"].startswith("Greater") for x in gems), GEM_CAP),
        "fragments": None if fragments is None
        else sum(FRAGMENT_POINTS.get(x["grade"], 0) for x in fragments),
        "proficiencies": total("proficiencies"),
        "mastery": None if profs is None
        else sum(p["mastery"] is True for p in profs[:PROF_PAGE]),
        "tier_sum": d.get("tier_sum"),
        "world": world,
    }
