#!/usr/bin/env python3
"""Trwały zapis bazy między uruchomieniami: osobna gałąź "bazaar-data" w Twoim repozytorium.

  python state.py restore   przed przebiegiem
  python state.py save      po przebiegu

Gałąź ma zawsze jeden commit (repozytorium nie puchnie) i pliki:
bazaar.db.gz (bieżący stan) oraz backup.db.gz (stan z poprzedniego dnia),
a także data.json, flips.json i flip-results.json z danymi dla dashboardu.
"""

import gzip
import os
import sqlite3
import subprocess
import sys
from datetime import datetime, timezone

import config

BRANCH = "bazaar-data"
FILES = ("bazaar.db.gz", "backup.db.gz")
DASHBOARD = "data.json"   # czytany przez stronę z folderu docs/


def git(*args, data=None, check=True):
    result = subprocess.run(["git", *args], input=data, capture_output=True)
    if check and result.returncode:
        raise RuntimeError(f"git {args[0]}: {result.stderr.decode(errors='replace').strip()}")
    return result


def fetch():
    """True, gdy pobrano gałąź; False, gdy jeszcze nie istnieje; wyjątek przy błędzie."""
    found = git("ls-remote", "--exit-code", "--heads", "origin", BRANCH, check=False)
    if found.returncode == 2:
        return False
    if found.returncode:
        raise RuntimeError("Nie można sprawdzić gałęzi z historią: "
                           + found.stderr.decode(errors="replace").strip())
    git("fetch", "-q", "--depth", "1", "origin", BRANCH)
    return True


def healthy(path):
    try:
        with sqlite3.connect(path) as db:
            return db.execute("PRAGMA quick_check").fetchone()[0] == "ok"
    except sqlite3.DatabaseError:
        return False


def restore(path=config.DB_PATH):
    if not fetch():
        print("Brak zapisanej historii: start od zera")
        return
    for name in FILES:
        blob = git("show", f"FETCH_HEAD:{name}", check=False)
        if blob.returncode:
            continue
        try:
            with open(path, "wb") as f:
                f.write(gzip.decompress(blob.stdout))
        except (OSError, EOFError):
            continue
        if healthy(path):
            # Needed to flag failed attempts without replacing valid rows by an empty export.
            for filename in (DASHBOARD, "flips.json"):
                previous = git("show", f"FETCH_HEAD:{filename}", check=False)
                if not previous.returncode:
                    with open(filename, "wb") as file:
                        file.write(previous.stdout)
            print(f"Przywrócono historię z {name}")
            return
    raise RuntimeError("Zapisana historia jest uszkodzona; przerywam, żeby jej nie nadpisać")


def save(path=config.DB_PATH):
    if not os.path.exists(path):
        print("Nie ma czego zapisać")
        return
    copy = path + ".copy"
    source, target = sqlite3.connect(path), sqlite3.connect(copy)
    with target:
        source.backup(target)
    source.close()
    target.close()
    if not healthy(copy):
        raise RuntimeError("Baza po przebiegu jest uszkodzona; nie zapisuję")
    with open(copy, "rb") as f:
        current = git("hash-object", "-w", "--stdin", data=gzip.compress(f.read())).stdout
    os.remove(copy)
    blobs = {"bazaar.db.gz": current.decode().strip()}
    for name in (DASHBOARD, "flips.json", "flip-results.json"):
        if os.path.exists(name):
            with open(name, "rb") as f:
                blobs[name] = git("hash-object", "-w", "--stdin",
                                       data=f.read()).stdout.decode().strip()

    before = ""
    if fetch():
        before = git("rev-parse", "FETCH_HEAD").stdout.decode().strip()
        for name in (DASHBOARD, "flips.json", "flip-results.json"):
            if name not in blobs:  # przebieg bez eksportu nie kasuje ostatnich danych
                old = git("rev-parse", "-q", "--verify", f"FETCH_HEAD:{name}", check=False)
                if not old.returncode:
                    blobs[name] = old.stdout.decode().strip()
        day = git("log", "-1", "--format=%cd", "--date=format-local:%Y-%m-%d",
                  "FETCH_HEAD").stdout.decode().strip()
        today = datetime.now().strftime("%Y-%m-%d")
        # pierwszy zapis dnia przenosi wczorajszy stan do kopii
        wanted = "backup.db.gz" if day == today else "bazaar.db.gz"
        old = git("rev-parse", "-q", "--verify", f"FETCH_HEAD:{wanted}", check=False)
        if old.returncode:
            old = git("rev-parse", "FETCH_HEAD:bazaar.db.gz")
        blobs["backup.db.gz"] = old.stdout.decode().strip()

    tree = "".join(f"100644 blob {sha}\t{name}\n" for name, sha in sorted(blobs.items()))
    tree_sha = git("mktree", data=tree.encode()).stdout.decode().strip()
    for who in ("AUTHOR", "COMMITTER"):
        os.environ.setdefault(f"GIT_{who}_NAME", "bazaar-hunter")
        os.environ.setdefault(f"GIT_{who}_EMAIL", "bazaar-hunter@users.noreply.github.com")
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    commit = git("commit-tree", tree_sha, "-m", f"stan {stamp}").stdout.decode().strip()
    git("push", "-q", f"--force-with-lease=refs/heads/{BRANCH}:{before}", "origin", f"{commit}:refs/heads/{BRANCH}")
    print("Historia zapisana")


if __name__ == "__main__":
    action = {"restore": restore, "save": save}.get(sys.argv[1] if len(sys.argv) > 1 else "")
    if not action:
        sys.exit("Użycie: python state.py restore|save")
    action()
