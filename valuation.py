"""Wycena na podstawie cen transakcyjnych.

Model: gradient boosting na log(cena) + korekta na bieżący rynek (ostatnie 30 dni).
Liczą się dwa modele i ich średnia geometryczna: pierwszy zna tylko cechy postaci,
drugi także dzień sprzedaży i wycenia na najnowszy dzień archiwum. Do cech weszły
liczby rzeczy ze store (rodzaje przedmiotów, outfity, mounty).

Porównanie z poprzednią wersją (27.12.2026, korekty tylko z przeszłości, jak na żywo):
lvl 700+ i sword 120+, n=903: typowy błąd 12,3% -> 11,8%; wszyscy 700+, n=2797:
13,2% -> 12,7%. Poprawa mała, w dwóch ostatnich miesiącach w segmencie nieodróżnialna
od szumu. Questy, gemy po modach i broń nie pomagały, więc ich w cenie nie ma.
Widełki i wiarygodność pochodzą z testu wstecznego: model uczony tylko na starszych
sprzedażach zgaduje nowsze, a rozrzut jego pomyłek daje widełki.
Gdy brakuje danych lub porównań, wyceny nie ma.
"""

import datetime as dt
import zlib
from collections import Counter

import numpy as np

import similarity
from sklearn.ensemble import HistGradientBoostingRegressor

from features import FEATURES

REQUIRED = ("level", "charm", "boss")
BAGS, BAG_PERCENT = 7, 85
CORRECTION_DAYS = 30
CORRECTION_SHRINK = 0.7
CALIBRATION_LEVELS = (600, 1100)
# Mocne knighty model zawyżał bardziej niż resztę rynku. Dodatkowy mnożnik z błędów
# dwóch ostatnich 30-dniowych testów; w sprawdzeniu 26.12.2026 (n=579) typowy błąd
# spadł z 13,5% do 12,0%, a zawyżenia o ponad 20% z 26% do 18%.
SEGMENT_LEVELS = (700, 1100)
SEGMENT_SKILL = 115
SEGMENT_FOLDS = 2
SEGMENT_MIN = 100
CLASSES = ("mocna", "średnia", "słaba")
# Cena rynkowa podobnych: najpierw świeże sprzedaże, bo ceny się zmieniają. Test 27.12.2026
# (n=590): 45→90→180 dni myli się typowo o 16,3% i zawyża o 3,8%; samo 180 dni: 17,2% i 6,2%.
MARKET_WINDOWS = (45, 90, 180)
MARKET_MIN = 5
# grupy cech do pokazania, z czego składa się wycena
GROUPS = [("Level", ["level"]), ("Sword", ["sword"]), ("Axe", ["axe"]),
          ("Charm points", ["charm", "charm_expansion"]),
          ("Boss points", ["boss", "promotion"]),
          ("Gemy i mastery", ["gems", "greater_gems", "fragments", "proficiencies", "mastery"]),
          ("Skille", ["magic", "shielding"]),
          ("Kolekcje i dodatki", ["animus", "mounts", "outfits", "achievements",
                                  "prey_slots", "weekly_expansion", "tier_sum"]),
          ("Rzeczy ze store", ["store_items", "store_outfits", "store_mounts"]),
          ("Świat", ["world"])]


def shift(day, days):
    return (dt.date.fromisoformat(day) + dt.timedelta(days=days)).isoformat()


class Model:
    """Średnia z BAGS modeli, każdy uczony na innych 85% sprzedaży.

    Pojedynczy model jest chwiejny: po usunięciu 6 z 13 900 sprzedaży wycena jednej
    postaci potrafiła skoczyć o 15%, a po uśrednieniu o 3,5% (test 29.12.2026).
    Typowy błąd na przyszłych sprzedażach bez zmian: 12,3% -> 12,2%.
    """

    def __init__(self, sales):
        self.worlds = {w: i for i, w in enumerate(sorted({s["world"] for s in sales}))}
        days = np.array([dt.date.fromisoformat(s["end"]).toordinal() for s in sales])
        self.latest = int(days.max())
        train = self.matrix(sales)
        train[:, np.isnan(train).all(axis=0)] = 0  # kolumna bez żadnych danych
        target = np.log([s["price"] for s in sales])
        self.parts = []
        for k in range(BAGS):
            # Przydział po ID aukcji: nowe sprzedaże nie przetasowują starych.
            keep = np.array([zlib.crc32(f"{s.get('id', i)}/{k}".encode()) % 100 < BAG_PERCENT
                             for i, s in enumerate(sales)])
            plain, dated = [HistGradientBoostingRegressor(
                loss="absolute_error", max_iter=700, learning_rate=0.04, max_leaf_nodes=31,
                categorical_features=[len(FEATURES)], random_state=0) for _ in range(2)]
            plain.fit(train[keep], target[keep])
            dated.fit(np.column_stack([train, days])[keep], target[keep])
            self.parts.append((plain, dated))

    def matrix(self, items):
        return np.array([[np.nan if x[k] is None else x[k] for k in FEATURES]
                         + [self.worlds.get(x["world"], np.nan)] for x in items], float)

    def predict(self, items):
        rows = self.matrix(items)
        dated_rows = np.column_stack([rows, np.full(len(items), self.latest)])
        logs = [plain.predict(rows) + dated.predict(dated_rows) for plain, dated in self.parts]
        return np.exp(np.mean(logs, axis=0) / 2)


def fit_corrected(sales, cut):
    """Model na sprzedażach sprzed `cut` i mnożnik korygujący na bieżący rynek."""
    past = [s for s in sales if s["end"] < cut]
    border = shift(cut, -CORRECTION_DAYS)
    older = [s for s in past if s["end"] < border]
    recent = [s for s in past if s["end"] >= border and 500 <= s["level"] <= 1200]
    factor = 1.0
    if len(recent) >= 100 and len(older) >= 1000:
        errors = np.log([s["price"] for s in recent]) - np.log(Model(older).predict(recent))
        factor = float(np.exp(CORRECTION_SHRINK * np.median(errors)))
    return Model(past), factor, past


class Comparables:
    def __init__(self, sales):
        self.sales = sales
        self.level = np.array([s["level"] for s in sales], float)
        self.skills = {key: np.array([s.get(key) or -99 for s in sales], float)
                       for key in ("sword", "axe")}
        self.charm = np.array([-1e9 if s["charm"] is None else s["charm"] for s in sales], float)
        self.end = np.array([s["end"] for s in sales])

    def find(self, x, cut):
        """Sprzedaże z 180 dni przed `cut`: level ±40, ten sam skill ±2, charm ±2500."""
        weapon = x.get("weapon", "sword")
        mask = ((np.abs(self.level - x["level"]) <= 40) & (np.abs(self.skills[weapon] - x[weapon]) <= 2)
                & (np.abs(self.charm - x["charm"]) <= 2500)
                & (self.end >= shift(cut, -180)) & (self.end < cut))
        found = [self.sales[i] for i in np.flatnonzero(mask)]
        found.sort(key=lambda s: abs(s["level"] - x["level"]) / 40
                   + abs(s[weapon] - x[weapon]) / 2 + abs(s["charm"] - x["charm"]) / 2500
                   + abs((s["boss"] or 0) - x["boss"]) / 4000)
        return found


def classify(estimate, comps):
    """(oparcie w danych albo None, powód).

    Uwaga: w teście wstecznym etykieta prawie nie różnicuje błędu (ok. 13-14% w każdej
    klasie). Mówi, ile jest porównań i czy zgadzają się z modelem, nie jak trafna jest liczba.
    """
    n = len(comps)
    if n < 3:
        return None, f"za mało porównywalnych sprzedaży ({n}, potrzeba 3)"
    prices = np.array([s["price"] for s in comps])
    median = float(np.median(prices))
    q1, q3 = np.quantile(prices, [0.25, 0.75])
    gap, spread = abs(estimate / median - 1), (q3 - q1) / median
    if gap > 0.4:
        return None, f"model i porównania rozjeżdżają się o {gap:.0%}"
    why = f"porównywalne sprzedaże: {n}, rozrzut ich cen {spread:.0%}, model vs mediana porównań {gap:.0%}"
    if n >= 15 and gap <= 0.15:
        return "mocna", why
    if n >= 6 and gap <= 0.25:
        return "średnia", why
    return "słaba", why


def backtest(sales, folds=3, levels=CALIBRATION_LEVELS):
    """Kolejne miesiące: ucz na przeszłości, zgaduj przyszłość. Zwraca listę wyników."""
    last = sales[-1]["end"]
    comparables = Comparables(sales)
    results = []
    for k in range(folds, 0, -1):
        cut, stop = shift(last, -30 * k + 1), shift(last, -30 * (k - 1) + 1)
        test = [s for s in sales if cut <= s["end"] < stop and levels[0] <= s["level"] <= levels[1]
                and all(s[f] is not None for f in REQUIRED)]
        if not test:
            continue
        model, factor, _ = fit_corrected(sales, cut)
        for sale, estimate in zip(test, model.predict(test) * factor):
            for weapon in ("sword", "axe"):
                if sale.get(weapon) is None:
                    continue
                # Both profiles share the model with two distinct inputs. Calibrate
                # each profile only against historical observations of that skill.
                if weapon == "axe" and sale[weapon] < SEGMENT_SKILL:
                    continue
                target = dict(sale, weapon=weapon)
                grade, _ = classify(estimate, comparables.find(target, cut))
                results.append({"sale": target, "estimate": float(estimate), "grade": grade,
                                "cut": cut})
    return results


def in_segment(x):
    return (SEGMENT_LEVELS[0] <= x["level"] <= SEGMENT_LEVELS[1]
            and (x.get(x.get("weapon", "sword")) or 0) >= SEGMENT_SKILL)


def segment_factor(results):
    """Mnożnik dla mocnych knightów z ostatnich testów wstecznych; 1.0 przy małej próbie."""
    cuts = sorted({r["cut"] for r in results})[-SEGMENT_FOLDS:]
    ratios = [r["sale"]["price"] / r["estimate"] for r in results
              if r["cut"] in cuts and in_segment(r["sale"])]
    if len(ratios) < SEGMENT_MIN:
        return 1.0
    return float(min(1.15, max(0.85, np.median(ratios))))


class Valuator:
    segment = 1.0  # starszy model z cache nie ma tej wartości

    def __init__(self, sales, unsold=(), today=None):
        if len(sales) < 1000:
            raise ValueError(f"Za mało transakcji do wyceny ({len(sales)})")
        self.sales = sales
        self.unsold = list(unsold)
        self.last = sales[-1]["end"]
        self.today = today or dt.date.today().isoformat()
        cut = shift(self.last, 1)
        self.model, self.factor, _ = fit_corrected(sales, cut)
        self.cut = cut
        self.comparables = Comparables(sales)
        results = backtest(sales)
        sword = [r for r in results if r["sale"]["weapon"] == "sword"]
        axe = [r for r in results if r["sale"]["weapon"] == "axe"]
        self.segment, self.bands = self.calibrate(sword)
        self.axe_segment, self.axe_bands = self.calibrate(axe)
        self.comparison_test = self.axe_test = None
        try:
            self.comparison_test = similarity.study(sales, self.comparables, cut, MARKET_WINDOWS)
            self.axe_test = similarity.study(sales, self.comparables, cut, MARKET_WINDOWS, "axe")
        except (KeyError, ValueError, TypeError, ArithmeticError) as exc:
            print(f"::warning::Brak testu median ({type(exc).__name__})")

    @staticmethod
    def calibrate(results):
        segment = segment_factor(results)
        results = [dict(r, estimate=r["estimate"] * (segment if in_segment(r["sale"]) else 1.0))
                   for r in results]
        bands = {}
        for grade in CLASSES:
            errors = np.array([np.log(r["sale"]["price"] / r["estimate"])
                               for r in results if r["grade"] == grade])
            if len(errors) >= 30:
                bands[grade] = {
                    "low": float(np.exp(np.quantile(errors, 0.2))),
                    "high": float(np.exp(np.quantile(errors, 0.8))),
                    "error": float(np.median(np.abs(np.expm1(-errors)))), "n": len(errors)}

        return segment, bands

    def scale(self, x):
        """Mnożnik rynkowy dla postaci; to samo dla wyceny i jej rozkładu."""
        segment = self.axe_segment if x.get("weapon") == "axe" else self.segment
        return self.factor * (segment if in_segment(x) else 1.0)

    def value(self, x):
        out = {"value": None, "low": None, "high": None, "confidence": None, "reason": "",
               "comps": [], "asking": None, "effects": [], "structure": None}
        weapon = x.get("weapon", "sword")
        missing = [f for f in (*REQUIRED, weapon) if x.get(f) is None]
        if missing:
            out["reason"] = "brak danych: " + ", ".join(missing)
            return out
        if not 400 <= x["level"] <= 1500:
            out["reason"] = f"level {x['level']} poza zakresem modelu (400-1500)"
            return out
        comps = self.comparables.find(x, self.cut)
        out["comps"] = comps
        estimate = float(self.model.predict([x])[0]) * self.scale(x)
        out["asking"] = self.asking(x)
        grade, why = classify(estimate, comps)
        age = (dt.date.fromisoformat(self.today) - dt.date.fromisoformat(self.last)).days
        if grade and age > 45:
            grade, why = "słaba", why + f", archiwum sprzed {age} dni"
        bands = self.axe_bands if weapon == "axe" else self.bands
        if grade not in bands:
            out["reason"] = why if grade is None else f"brak testu błędu dla klasy {grade}"
            return out
        band = bands[grade]
        out.update(value=int(round(estimate, -1)), low=int(round(estimate * band["low"], -1)),
                   high=int(round(estimate * band["high"], -1)), confidence=grade,
                   reason=f"{why}; typowy błąd takich wycen w teście {band['error']:.0%}",
                   effects=self.effects(x, comps, estimate),
                   structure=self.structure(x, comps))
        return out

    def on_world(self, x, world, v):
        """Ta sama postać na innym świecie: wynik przeskalowany proporcją z modelu."""
        if v["value"] is None or world not in self.model.worlds:
            return None
        here, there = self.model.predict([x, dict(x, world=world)])
        return {k: int(round(v[k] * float(there / here), -1)) for k in ("value", "low", "high")}

    def effects(self, x, comps, estimate):
        """Ile zmienia się wycena modelu, gdy cechę zastąpić typową dla podobnych postaci."""
        weapon = x.get("weapon", "sword")
        labels = {weapon: weapon, "charm": "charm", "boss": "boss points",
                  "greater_gems": "greater gems", "mastery": "mastery", "tier_sum": "tiery przedmiotów"}
        keys, variants = [], []
        for key in labels:
            typical = [s[key] for s in comps if s[key] is not None]
            if x.get(key) is None or not typical:
                continue
            middle = float(np.median(typical))
            if middle != x[key]:
                keys.append((key, middle))
                variants.append({**x, key: middle})
        if not variants:
            return []
        other = self.model.predict(variants) * self.scale(x)
        found = [(labels[k], x[k], round(m), float(estimate - v))
                 for (k, m), v in zip(keys, other) if abs(estimate - v) >= 0.02 * estimate]
        return sorted(found, key=lambda e: -abs(e[3]))[:4]

    def structure(self, x, comps):
        """Od typowej podobnej postaci do tej: ile wnosi każda grupa cech.

        Grupy podmieniane są kolejno, więc podział zależy od kolejności; suma daje
        dokładnie szacunek modelu.
        """
        current = dict(x)
        for key in FEATURES:
            values = [s[key] for s in comps if s[key] is not None]
            current[key] = float(np.median(values)) if values else x.get(key)
        current["world"] = Counter(s["world"] for s in comps).most_common(1)[0][0]
        steps = [current]
        for _, keys in GROUPS:
            current = {**current, **{k: x.get(k) for k in keys}}
            steps.append(current)
        prices = self.model.predict(steps) * self.scale(x)
        return {"baseline": int(round(prices[0])), "final": int(round(prices[-1])),
                "steps": [{"label": label, "delta": int(round(prices[i + 1] - prices[i]))}
                          for i, (label, _) in enumerate(GROUPS)]}

    def market(self, comps):
        """Za ile szły podobne postacie: mediana z najświeższego okresu z dość dużą próbą."""
        for days in MARKET_WINDOWS:
            prices = [s["price"] for s in comps if s["end"] >= shift(self.cut, -days)]
            if len(prices) >= MARKET_MIN:
                return {"n": len(prices), "median": round(float(np.median(prices))), "days": days}
        return None

    def asking(self, x):
        """Oferty, których nikt nie kupił (tylko informacja, nie wchodzą do wyceny)."""
        weapon = x.get("weapon", "sword")
        prices = [s["price"] for s in self.unsold
                  if abs(s["level"] - x["level"]) <= 40 and s.get(weapon) is not None
                  and abs(s[weapon] - x[weapon]) <= 2 and s["charm"] is not None
                  and abs(s["charm"] - x["charm"]) <= 2500
                  and s["end"] >= shift(self.cut, -180)]
        if not prices:
            return None
        return {"n": len(prices), "median": float(np.median(prices))}

    def previous_sales(self, name):
        return [s for s in self.sales if s["name"] == name]
