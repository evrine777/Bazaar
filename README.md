# Bazaar Hunter (etap 4: dashboard)

Monitor i wycena Elite Knightów z Tibia Char Bazaar, z myślą o transferze na Celestę.
Bez ręcznego wpisywania danych.

## Automat na GitHub Actions
Co 30 minut skan i alerty na Discordzie, bez Twojego komputera. Instrukcja krok po kroku jest
w osobnym dokumencie. W skrócie: publiczne repozytorium, pliki z tego folderu,
`.github/workflows/bazaar.yml` (kopia: `workflow_do_wklejenia.txt`), sekret `DISCORD_WEBHOOK_URL`,
potem Actions > Bazaar Hunter > Run workflow > `test`.

| Plik | Rola |
|---|---|
| `monitor.py` | jeden przebieg: skan, wycena, alerty, przerwa po odmowie dostępu |
| `state.py` | zapis bazy w gałęzi `bazaar-data` (jeden commit, kopia z poprzedniego dnia) |
| `alerts.json` | progi i częstość alertów |

## Dashboard
Folder `docs/` to strona dla GitHub Pages (Settings > Pages > Deploy from a branch > `main` / `/docs`).
Czyta `data.json` z gałęzi `bazaar-data`, który `export.py` zapisuje po każdym przebiegu.
Kryteria, budżet i obserwowane: `settings.json`. Lokalnie: po `python monitor.py run` skopiuj
`data.json` do `docs/` i uruchom `python -m http.server -d docs`.

## Start na własnym komputerze
    pip install -r requirements.txt
    python bazaar_hunter.py scan                # pierwszy przebieg
    python bazaar_hunter.py watch --minutes 60  # pętla (min. 15 minut)
    python bazaar_hunter.py top                 # ranking, ranking.csv (Excel) i raport.md
    python bazaar_hunter.py explain 1234567     # pełne uzasadnienie jednej aukcji
    python bazaar_hunter.py backtest            # jak bardzo myli się wycena
    python bazaar_hunter.py history 1234567     # historia bidów i terminu

Potrzebny jest `git` (archiwum sprzedaży). `--offline` pomija aktualizację archiwum i Exiva Trade.
Kryteria i budżet: `settings.json`. Wagi, progi i koszty: `weights.json`.
Po aktualizacji z etapu 1 zostaw plik `bazaar.db`; szczegóły trwających aukcji pobiorą się ponownie.

## Co pokazuje dla każdej aukcji
| Pole | Znaczenie |
|---|---|
| bid / minimum | to, co strona pokazuje teraz. To nie jest cena końcowa |
| wartość | szacunek z cen transakcyjnych, z przedziałem (w teście trafiało w niego 6 na 10) |
| różnica TC i % | wartość minus (bid + transfer) |
| max oferta | dolna granica przedziału, minus zapas, minus transfer |
| próg odsprzedaży | wartość po 12% prowizji i 50 TC opłaty |
| ocena 0-100 | ważona ocena atrakcyjności, nie wartość |
| wiarygodność | ile jest porównań i czy zgadzają się z modelem |

Wagi zmieniają tylko ocenę 0-100. Nie zmieniają szacunku w TC.

## Transakcje i oferty
- **Transakcje** (podstawa wyceny): zakończone, nieanulowane aukcje z licytacją, cena Winning Bid.
- **Oferty** (tylko informacja): minimum aukcji, których nikt nie kupił, oraz bidy trwających aukcji.
  Nie wchodzą do modelu.

## Jak powstaje wycena
Gradient boosting na sprzedanych Knightach od level 300, z korektą na ceny z ostatnich 30 dni.
Cechy: level, sword, magic, shielding, charm, boss, promotion points, animus, mounty, outfity,
achievement points, charm expansion, prey slot, weekly expansion, gemy (w tym greater), fragmenty,
proficiencies, mastery, tiery przedmiotów, świat.

Wyceny **nie ma**, gdy: brakuje level, sword, charm lub boss; level jest poza 400-1500; jest mniej niż
3 porównywalne sprzedaże z 180 dni (level ±40, sword ±2, charm ±2500); model różni się od ich
mediany o ponad 40%.

## Jak bardzo się myli (test z 24.12.2026)
Model uczony tylko na starszych sprzedażach zgadywał nowsze (EK 700-1000, ostatnie 90 dni, n=1335):
- typowy błąd 13,8%, 66% trafień w ±20%;
- zawyżał przeciętnie o 6%, w ostatnim miesiącu o 9%;
- EK 800-900 ze sword 123+: błąd 12,4%, ale tylko 59 przypadków;
- około 15% postaci nie dostałoby wyceny;
- etykieta wiarygodności **prawie nie różnicuje błędu** (mocna 14,3%, średnia 12,9%, słaba 13,6%).

Wynik jest lekko optymistyczny: okno i siłę korekty rynkowej dobrałem na tych samych danych.
Zwykła mediana dla podobnego level i sword myli się o ok. 20%.

## Ograniczenia
- Strona aukcji ucina długie listy. Liczby gemów, proficiencies i quest lines biorę razem
  z dopiskiem "(N more entries)". Mastery i greater gems liczę z widocznej części (tak samo
  w archiwum przy uczeniu). Część nazw questów bywa niewidoczna i jest oznaczona jako "nie wiadomo".
  Nie pobieram kolejnych stron list.
- Questy nie wchodzą do wartości w TC (w archiwum często ich brakuje). Liczą się jako potencjał w ocenie.
- "Potencjał" to fakty (nieukończone questy, wolne charm points), bez przypisanej ceny.
- Hirelingi, store items, imbuements, mapa i bestiary nie wchodzą do modelu.

## Źródła danych
| Źródło | Co daje | Stan sprawdzenia (24.12.2026) |
|---|---|---|
| tibia.com/charactertrade | trwające aukcje i szczegóły | Skaner NIE był uruchomiony na żywo. Parser sprawdzony na zapisanych stronach. |
| api.tibiadata.com/v4/worlds | PvP, BattlEye, typ transferu | Pola sprawdzone w kodzie API; brak wywołania na żywo. |
| GitHub tibiagram, gałąź `data` | zakończone aukcje od 03.2026 | 13 909 transakcji Knightów. Dane osoby trzeciej, brak pliku licencji: na własny użytek. |
| [Exiva Trade](https://exivatrade.com/) (CC BY 4.0) | mediana EK w przedziale 100 level | Tylko tło. Pobieranie ze strony nie sprawdzone na żywo; w razie porażki kopia z 23.12.2026, ważna 60 dni. |
| [TibiaWiki: transfer](https://tibia.fandom.com/wiki/Character_World_Transfer) | 750 TC, express 1500 TC | Sprawdź w Tibii przed zakupem. |
| [TibiaWiki: aukcje](https://tibia.fandom.com/wiki/Character_Auctions) | 50 TC opłaty, 12% prowizji | jw. |

Mediany archiwum dla Knightów 700-999 zgadzają się z Exiva Trade z dokładnością do kilku procent.

## Zasady dostępu
- Skaner czyta robots.txt, robi przerwy 3 s i zatrzymuje się przy 403 lub wyzwaniu anty-botowym.
  Nie udaje przeglądarki i nie obchodzi blokad.
- Nie potwierdziłem, czy regulamin CipSoft pozwala na automatyczne pobieranie ze strony.
  Sprawdź Tibia Rules lub zapytaj supportu przed pracą ciągłą.

## Testy
    python -m unittest -v
