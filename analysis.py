"""Czy postać można przenieść na docelowy świat."""

import config


def transfer_check(source, target, worlds, transfer_text=None):
    """Zwraca (True/False/None, powód). None = nie da się potwierdzić."""
    if source == target:
        return True, f"postać już jest na {target}"
    src, dst = worlds.get(source), worlds.get(target)
    if not src or not dst:
        return None, "brak danych o świecie"
    if dst.get("transfer_type") == "blocked":
        return False, f"{target} nie przyjmuje transferów"
    if src.get("transfer_type") == "locked" and dst.get("transfer_type") != "locked":
        return False, f"{source} jest zamknięty (locked)"

    s, t = src.get("pvp_type"), dst.get("pvp_type")
    if not s or not t:
        return None, "brak typu PvP"
    allowed = {
        "Optional PvP": {"Optional PvP"},
        "Open PvP": {"Open PvP", "Retro Open PvP", "Optional PvP"},
        "Retro Open PvP": {"Open PvP", "Retro Open PvP", "Optional PvP"},
    }
    if "Hardcore" not in s:
        if s not in allowed:
            return None, f"nieznany typ PvP: {s}"
        if t not in allowed[s]:
            return False, f"PvP: {s} -> {t} niedozwolone"

    # świat chroniony BattlEye od startu przyjmuje tylko postacie z takich światów
    if dst.get("battleye_date") == "release" and src.get("battleye_date") != "release":
        return False, f"BattlEye: {target} chroniony od startu, {source} nie"

    reason = "reguły światów pozwalają"
    if "Hardcore" in s:
        reason += " (sprawdź wyjątek Calvera)"
    if transfer_text is None:
        return None, reason + ", brak informacji o transferze postaci"
    if "immediately" not in transfer_text.lower():
        reason += f"; uwaga, transfer: {transfer_text}"
    return True, reason
