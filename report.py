"""Wyświetlanie wyników: linia w konsoli, CSV, raport Markdown."""

import csv

import numpy as np

COLUMNS = [("score", "ocena_0_100"), ("data_pct", "dane_%"), ("id", "id"), ("name", "nazwa"),
           ("level", "level"), ("world", "swiat"), ("weapon", "broń"), ("sword", "sword"), ("axe", "axe"), ("charm", "charm"),
           ("boss", "boss"), ("greater_gems", "greater_gems"), ("mastery", "mastery"),
           ("quests", "questy"), ("bid_type", "rodzaj_oferty"), ("bid", "bid_TC"),
           ("extra_cost", "koszty_TC"), ("value", "wartosc_TC"), ("value_low", "wartosc_od"),
           ("value_high", "wartosc_do"), ("gap_tc", "roznica_TC"), ("gap_pct", "roznica_%"),
           ("max_bid", "max_oferta_TC"), ("resale_breakeven", "prog_odsprzedazy_TC"),
           ("confidence", "wiarygodnosc_oparcie_w_danych"), ("reason", "podstawa"), ("transfer", "transfer"),
           ("transfer_info", "transfer_info"), ("end_utc", "koniec_utc"), ("notes", "uwagi"), ("braki", "braki_danych")]

PART_NAMES = {"price_gap": "okazja cenowa", "sword": "sword", "axe": "axe", "charm": "charm",
              "boss": "boss", "level": "level", "gems": "gemy", "mastery": "mastery",
              "free_quests": "Soul War i Primal", "quests": "questy", "collections": "outfity, mounty, store", "transfer": "transfer"}


def tc(value):
    return "?" if value is None else f"{value:,.0f}".replace(",", " ")


def gap(r):
    return "?" if r["gap_tc"] is None else f"{r['gap_tc']:+} TC ({r['gap_pct']:+}%)"


def skill_text(row):
    weapon = row.get("weapon", "sword")
    return f"{weapon.title()} {tc(row.get(weapon))}"


def line(r):
    base = f"{r['score']:5} | {r['name']} ({r['level']}, {skill_text(r)}) | {r['bid_type']} {tc(r['bid'])}"
    if r["value"] is None:
        return f"{base} | brak wyceny: {r['reason']} | id {r['id']}"
    return (f"{base} | wartość {tc(r['value'])} ({tc(r['value_low'])}-{tc(r['value_high'])}) | "
            f"różnica {gap(r)} | max {tc(r['max_bid'])} | "
            f"dane: {r['confidence']} | transfer {r['transfer']} | id {r['id']}")


def block(r):
    out = [f"## {r['name']} · ocena {r['score']}/100",
           f"Level {r['level']}, {r['world']}, {skill_text(r)}, charm {tc(r['charm'])}, "
           f"boss {tc(r['boss'])}, greater gems {r['greater_gems']}, mastery {r['mastery']}, "
           f"questy {r['quests']}. Koniec (UTC): {r['end_utc']}.", "",
           f"- {r['bid_type']}: **{tc(r['bid'])} TC**, koszty dodatkowe: {r['cost_note']}"]
    if r["value"] is None:
        out.append(f"- **Brak wyceny**: {r['reason']}")
    else:
        out += [f"- Wartość rynkowa: **{tc(r['value'])} TC** "
                f"(przedział {tc(r['value_low'])}-{tc(r['value_high'])}; "
                "w teście mieściło się w nim 6 sprzedaży na 10)",
                f"- Różnica po kosztach: {gap(r)}",
                "- Maksymalna oferta: " + ("nie kupować (brak transferu)" if r["max_bid"] is None
                                           else f"**{tc(r['max_bid'])} TC**"),
                f"- Odsprzedaż zwraca się przy zakupie poniżej {tc(r['resale_breakeven'])} TC "
                "(po prowizji i opłacie, bez transferu)",
                f"- Wiarygodność, oparcie w danych: {r['confidence']} ({r['reason']})"]
    out.append(f"- Transfer: {r['transfer']} ({r['transfer_info']})")
    if r["notes"]:
        out.append(f"- Uwaga: {r['notes']}")
    out.append("- Składowe oceny: " + ", ".join(
        f"{PART_NAMES[k]} {v}" for k, v in r["parts"].items()))
    if r["effects"]:
        out.append("- Co przesuwa wycenę modelu względem typowej podobnej postaci: " + "; ".join(
            f"{name} {own} (typowo {typical}) {effect:+.0f} TC"
            for name, own, typical, effect in r["effects"]))
    if r["missing_quests"]:
        out.append("- Potencjał, nieukończone ważne questy: " + ", ".join(r["missing_quests"]))
    if r["unknown_quests"]:
        out.append("- Nie wiadomo (lista na stronie ucięta): " + ", ".join(r["unknown_quests"]))
    if r["comps"]:
        out += ["", "Najbliższe **transakcje**:", "",
                f"| Postać | Data | Level | {r['weapon'].title()} | Charm | Cena TC |", "|---|---|---|---|---|---|"]
        out += [f"| {s['name']} | {s['end']} | {s['level']} | {s[r['weapon']]} | {tc(s['charm'])} | "
                f"{tc(s['price'])} |" for s in r["comps"]]
    if r["asking"]:
        out += ["", f"**Oferty niesprzedane** (nie wchodzą do wyceny): {r['asking']['n']} "
                    f"podobnych, mediana żądanej ceny {tc(r['asking']['median'])} TC."]
    if r["history"]:
        out.append("Wcześniejsze sprzedaże tej nazwy: " + ", ".join(
            f"{s['end']}: {tc(s['price'])} TC" for s in r["history"]))
    if r["exiva"]:
        out.append(f"Tło z Exiva Trade (CC BY 4.0, {r['exiva']['as_of']}): mediana wszystkich EK "
                   f"w tym przedziale level {tc(r['exiva']['median'])} TC z {tc(r['exiva']['n'])} "
                   "sprzedaży.")
    return "\n".join(out) + "\n"


def write_csv(rows, path):
    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f, delimiter=";")
        writer.writerow([name for _, name in COLUMNS])
        # przecinek dziesiętny, żeby polski Excel czytał liczby
        writer.writerows([str(r[key]).replace(".", ",") if isinstance(r[key], float) else r[key]
                          for key, _ in COLUMNS] for r in rows)


def write_markdown(rows, path):
    with open(path, "w", encoding="utf-8") as f:
        f.write("# Bazaar Hunter\n\n" + "\n".join(block(r) for r in rows))


def backtest_stats(results):
    price = np.array([r["sale"]["price"] for r in results], float)
    estimate = np.array([r["estimate"] for r in results])
    error = np.abs(estimate - price) / price
    return (len(results), float(np.median(error)), float(np.mean(error <= 0.2)),
            float(np.median((estimate - price) / price)))


def print_backtest(valuator):
    from valuation import CLASSES, backtest
    profiles = backtest(valuator.sales, levels=(700, 1000))
    results = [r for r in profiles if r["sale"]["weapon"] == "sword"]

    def show(label, subset):
        if subset:
            n, error, within, bias = backtest_stats(subset)
            print(f"{label:28} n={n:4}  typowy błąd {error:5.1%}  w ±20%: {within:4.0%}  "
                  f"przesunięcie {bias:+.1%}")

    print("Test wsteczny, EK level 700-1000, ostatnie 90 dni archiwum:")
    show("wszystkie", results)
    for grade in CLASSES + (None,):
        show(f"dane: {grade or 'brak wyceny'}", [r for r in results if r["grade"] == grade])
    for cut in sorted({r["cut"] for r in results}):
        show(f"od {cut}", [r for r in results if r["cut"] == cut])
    show("EK 800-900, sword 123+", [r for r in results if 800 <= r["sale"]["level"] <= 900
                                      and r["sale"]["sword"] >= 123])
    show("EK 800-900, axe 123+", [r for r in profiles if r["sale"]["weapon"] == "axe"
                                   and 800 <= r["sale"]["level"] <= 900 and r["sale"]["axe"] >= 123])
