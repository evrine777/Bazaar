"""Regular transfer availability is specific to an auction, unlike world transfer_type."""
import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

UTC = timezone.utc
POLAND = ZoneInfo("Europe/Warsaw")
MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()


def parse_window(text):
    """Distinguish a known immediate transfer from missing or malformed data."""
    text = " ".join((text or "").split()).lower().rstrip(".")
    text = re.sub(r"^regular world transfer\s*:\s*", "", text)
    text = re.sub(r"^can be purchased and used\s+", "", text)
    if text == "immediately":
        return "immediate", None
    m = re.fullmatch(r"after ([a-z]{3}) (\d{1,2}) (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))? (ces?t)", text)
    if m:
        try:
            tz = timezone(timedelta(hours=2 if m[7] == "cest" else 1))
            instant = datetime(int(m[3]), MONTHS.index(m[1])+1, int(m[2]), int(m[4]),
                               int(m[5]), int(m[6] or 0), tzinfo=tz)
            return "dated", instant.astimezone(UTC)
        except ValueError:
            pass
    return "unknown", None


def quote(world, target, text, costs, *, end=None, now=None, allowed=True):
    """Quote moving as soon as the auction finishes. Report the wait option separately."""
    now = now or datetime.now(UTC)
    purchase = max(end, now) if end else now
    regular, express = costs["transfer"], costs["express_transfer"]
    status, at = parse_window(text)
    date = at.astimezone(POLAND).strftime("%d.%m.%Y %H:%M:%S %Z") if at else None
    if world == target:
        kind, cost, note = "home", 0, f"Już na {target} · 0 TC"
    elif allowed is False:
        kind, cost, note = "blocked", None, f"Transfer na {target} niedostępny"
    elif status == "unknown":
        kind, cost, note = "unknown", None, f"Brak terminu · {regular} lub {express} TC"
    elif at and at > purchase:
        kind, cost = "express", express
        note = f"Express {express} TC · zwykły {regular} TC od {date}"
    else:
        kind, cost = "regular", regular
        note = f"Zwykły {regular} TC" + (f" od {date}, przed końcem aukcji" if at and at > now else " po zakupie")
    return dict(transfer_kind=kind, regular_at=at.isoformat() if at else None,
                extra_cost=cost, cost_note=note)
