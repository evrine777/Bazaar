# Bazaar Hunter

Monitor i wycena Elite Knightów z Tibia Char Bazaar, z myślą o transferze na Celestę.
Bez ręcznego wpisywania danych.

## Automat na GitHub Actions
Skany idą co ok. 30 minut: po każdym przebiegu **Bazaar Hunter Live** (`hunter-live.yml`) budzik `hunter-timer.yml` czeka na **Wait timer** środowiska `co-30-minut` (Settings → Environments, wartość 25) i startuje następny. Harmonogram o :00 i :30 jest zapasem, który wznawia łańcuch, bo GitHub często opóźnia lub pomija takie starty. Skan startuje też po zmianach kodu skanera. Nagłówek pokazuje godzinę skanu i po rozwinięciu jego wiek. Aktywna karta sprawdza aktualizacje co 5 minut. Sekret DISCORD_WEBHOOK_URL pozostaje w GitHub Actions. Alerty i dzienne podsumowanie Discord są włączone w `alerts.json`. Zmiany bidów dotyczą całego rankingu EK. Poprzedni workflow Bazaar Hunter jest wyłączony.

| Plik | Rola |
|---|---|
| `live_feed.py` | publiczne aktualne aukcje i szczegóły Exiva Trade |
| `monitor.py` | wycena i alerty Discord |
| `state.py` | zachowanie historii i ostatniego poprawnego data.json w gałęzi bazaar-data |
| `alerts.json` | progi alertów |

## Dashboard
Prywatny panel jest hostowany w Sites i automatycznie czyta aktualny data.json z gałęzi bazaar-data. Link jest w rozmowie ChatGPT. Folder docs/ zawiera również wersję pod GitHub Pages. Budżet i obserwowane z panelu zostają na urządzeniu. Plik settings.json zawiera publiczne kryteria skanera. Na własnym komputerze po udanym skanie skopiuj data.json do docs/ i uruchom python -m http.server -d docs.

### Zmiany w rankingu
[Zmiany](https://evrine777.github.io/Bazaar/#zmiany) obejmują aktywne aukcje EK z ostatnich 24 godzin lub 7 dni. „Nowa w skanerze” oznacza pierwszy odczyt. Godziny dotyczą zapisów skanera. Zdarzenia pomiędzy odczytami mogą nie być widoczne. Dostępne zakresy to wszystkie EK, aukcje zgodne z lokalnymi filtrami rankingu i obserwowane.

### Wyceny trzech źródeł

Widok **Wyceny** w rankingu (adres z końcówką `#wyceny`) zestawia wartości bez transferu. Kliknięcie nazwy postaci otwiera pełne kwoty, daty i różnice względem naszego modelu. Kolumny źródeł prowadzą do odpowiedniej oferty. Dane opcjonalne nie zmieniają wyceny Bazaar Hunter, punktacji, kolejności, limitu, budżetu ani alertów.

- **Nasz model** korzysta z historii transakcji. Przy braku wyceny panel nie uzupełnia jej danymi z innego serwisu.
- **Exiva Trade** zwraca przy aukcji cenę lub przedział i ocenę. Dokładna cena może wymagać zalogowania. Mediany dla grup leveli pozostają wyłącznie statystyką rynku.
- **Exevo Pan** udostępnia pole Estimated price na karcie aukcji. Skaner odczytuje publiczny HTML po sprawdzeniu robots.txt. Przy odmowie dostępu kończy próbę. Oznaczenie Pro wymaga potwierdzenia dla danej aukcji. W razie braku odczytu panel może zachować ostatnią potwierdzoną informację o ograniczeniu przez maksymalnie 48 godzin. Brak danych nie oznacza zera ani wymogu Pro.

**Synchronizacja Exevo PRO bez API (zakładka Safari/Chrome):** w widoku Wyceny otwórz „Zakładka synchronizacji · wersja 2”. Jeśli masz stare połączenie, podmień adres zakładki na nowy kod. Skopiuj kod, dodaj zakładkę i podmień jej adres. Otwórz filtrowaną listę Exevo Pan, zaloguj się i uruchom zakładkę. Czyta ona wyłącznie widoczne karty i pole Estimated price, czekając na załadowanie cen. Zaczyna od pierwszej strony i przechodzi maksymalnie 8 stron. Dopasowanie następuje po identyfikatorze aukcji z linku do tibia.com. Po przejściu listy panel importuje dane z fragmentu adresu URL, czyści go i pokazuje liczbę stron, aukcji, odczytanych cen i dopasowań, także przy zerowym wyniku. Wartości PRO zostają w tej przeglądarce; nie są publikowane w gałęzi bazaar-data, nie wchodzą do modelu i nie trafiają na Discord. Publiczne wyceny mają pierwszeństwo. Operacja jest uruchamiana przez użytkownika, nie pracuje w tle. Jeżeli przeglądarka, układ strony lub dostęp do cen uniemożliwi odczyt, komunikat wskazuje częściowy import lub brak danych. Można wtedy użyć dotychczasowego importu tekstu.

Przy cenach widocznych po zalogowaniu możesz wkleić kwotę w szczegółach postaci. **Import z Exevo Pan** przyjmuje również tekst anglojęzycznych kart z polem Estimated price. Przed zapisem sprawdź dopasowanie po nazwie i levelu. Panel pomija niejednoznaczne dopasowania, ukryte kwoty i powtórzenia z różnymi cenami. Przechowuje wyłącznie kwotę i informacje identyfikujące wpis w pamięci lokalnej przeglądarki. Dane wklejone nie są wysyłane do GitHuba ani na Discord. Publiczna dokładna cena ma pierwszeństwo. Wpisy dotyczą tylko jednej aukcji i są usuwane przy otwarciu strony po jej zakończeniu.

## Jak czytać ranking

- Ranking w domyślnej kolejności dzieli aukcje na **Warto licytować**, **Do sprawdzenia** i **Za drogie**. Filtry i sortowanie są w rozwijanej sekcji nad listą.
- Panel pokazuje wartość na świecie postaci i szacowaną wartość na Celeście. Limit bidu i różnica do wyceny liczą się od niższej z nich. Wartość po przeniesieniu to szacunek modelu, nie cena transakcji.
- **Limit bidu** uwzględnia wycenę, margines bezpieczeństwa i wybrany transfer. Gdy budżet po odjęciu transferu jest niższy, to on wyznacza limit. **Zapas** to limit pomniejszony o ostatni bid lub minimum.
- **W limicie** pokazuje, które oferty z ostatniego skanu mieszczą się w limicie bidu. **Do 24 h** filtruje po końcu aukcji. **Express** pokazuje postacie, które po zakupie wymagają droższego transferu. W trybie oczekiwania ta sama grupa ma nazwę **Czekanie**.
- Widok listy i kart, filtry, obserwowane i budżet są zapisywane lokalnie. Odświeżenie strony pobiera ostatni zapisany skan. Nie wywołuje nowego przebiegu na GitHubie.
- Po zakończeniu aukcji **Brak wyniku** oznacza brak potwierdzonej sprzedaży, anulowania lub informacji o braku ofert. W takim przypadku panel nie podaje ceny końcowej.
- Alerty o postaciach bez wyceny mają oddzielne oznaczenie **Do sprawdzenia**. Dotychczasowe progi w `alerts.json` pozostają bez zmian.

## Testy

Uruchom `python -m unittest -q` i `node tests/dashboard.cjs`. Aby sprawdzić też wszystkie widoki na danych konkretnego skanu, wywołaj `node tests/dashboard.cjs data.json`. Testy widoków nie wysyłają wiadomości i nie wymagają danych logowania.

## Kiedy przenosisz postać
- **Po zakupie** to domyślny wariant w panelu i na Discordzie. Koszt wynosi 0 TC na świecie docelowym, 750 TC w przypadku transferu zwykłego lub 1500 TC, gdy po zakończeniu aukcji nadal obowiązuje blokada. Kwoty pochodzą z pliku `weights.json`.
- **Mogę poczekać** przelicza łączny koszt, różnicę do wyceny, maksymalny bid, punktację i filtr budżetu przy zwykłym transferze po podanym terminie. Ta opcja jest lokalna.
- Czas dostępności usługi jest odczytywany z opisu postaci z dokładnością do sekundy, z obsługą CET i CEST. Decyduje moment zakończenia licytacji. Zgodność światów jest sprawdzana osobno.
- Przy braku terminu zobaczysz obie możliwe kwoty. Filtr budżetu uwzględni droższy wariant. Skaner nie wyśle alertu o okazji z niepotwierdzonym transferem. Cena bieżąca nadal pochodzi z Exiva Trade.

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
| okazja do (max oferta) | dolna granica przedziału, minus zapas, minus transfer |
| rynkowo do | niższa z dwóch: szacunek modelu lub mediana podobnych sprzedanych (45, 90 lub 180 dni, min. 5), minus transfer |
| próg odsprzedaży | wartość po 12% prowizji i 50 TC opłaty |
| ocena 0-100 | ważona ocena atrakcyjności, nie wartość |
| wiarygodność | ile jest porównań i czy zgadzają się z modelem |

Wagi zmieniają tylko ocenę 0-100. Nie zmieniają szacunku w TC.

Ocena premiuje: sword od 120 (od 124 dużo wyżej), level od 700 (im wyższy tym lepiej, 800+
najbardziej), charm 10 000+, boss points od 5 000, Soul War i Primal Ordeal do zrobienia,
liczbę questów, gemy, mastery, outfity, mounty, rzeczy ze store (gdy opis aukcji je podaje)
i postacie, które już są na Celeście. Progi i wagi są w `weights.json`.

## Transakcje i oferty
- **Transakcje** (podstawa wyceny): zakończone, nieanulowane aukcje z licytacją, cena Winning Bid.
- **Oferty** (tylko informacja): minimum aukcji, których nikt nie kupił, oraz bidy trwających aukcji.
  Nie wchodzą do modelu.

## Jak powstaje wycena
Gradient boosting na sprzedanych Knightach od level 300, z korektą na ceny z ostatnich 30 dni.
Wynik to średnia dwóch modeli: jeden zna tylko cechy postaci, drugi także dzień sprzedaży.
W cenie są też liczby rzeczy ze store. Porównanie z poprzednią wersją (27.12.2026): dla lvl 700+
i sword 120+ typowy błąd 12,3% → 11,8% (n=903), czyli poprawa mała. Przy bardzo bogatym store
model myli się bardziej. Questy, gemy po modach i broń nie zmniejszały błędu, więc ich w cenie nie ma.
Dla levelu 700-1100 i sword 115+ dochodzi druga korekta z dwóch ostatnich testów wstecznych
(sprawdzenie 26.12.2026, n=579: typowy błąd 13,5% → 12,0%, zawyżenia o ponad 20% z 26% do 18%).

**Sprawdzian wyceny:** skaner zapamiętuje ostatnią wycenę przed końcem aukcji i po zakończeniu
zestawia ją z ceną sprzedaży (zakładka Rynek). Karta aukcji pokazuje też mediany podobnych
postaci. Gdy nasza kwota jest ponad 15% wyższa od sprzedanych, zapas jest oznaczony jako niepewny.
Cechy: level, sword, magic, shielding, charm, boss, promotion points, animus, mounty, outfity,
achievement points, charm expansion, prey slot, weekly expansion, gemy (w tym greater), fragmenty,
proficiencies, mastery, tiery przedmiotów, rzeczy ze store, świat.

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
- Bieżące aukcje i dane CP/BP ze źródła Exiva Trade. Charm points to suma wydanych i dostępnych punktów, gdy obie liczby są dostępne.
- Szczegóły z Tibia-Wiki mogą pojawić się później niż sama aukcja. Przy braku terminu skaner ponawia odczyt przy następnym skanie. Brak questu na liście ukończonych nie potwierdza dostępności nagrody. Questy nie są warunkiem zakupu.
- Szacowany koszt transferu i możliwość transferu wymagają potwierdzenia w grze.
- Wycena jest orientacyjna, na podstawie historycznych sprzedaży. Brak wystarczających porównań oznacza brak wyceny.
- Historia bidów obejmuje kolejne odczyty skanera. Ceny zakończonych aukcji są dodawane wyłącznie po potwierdzeniu wyniku.
- Przy odmowie dostępu lub błędzie źródła skaner zachowuje ostatni udany odczyt. Nie obchodzi blokad.

## Źródła
- [Exiva Trade](https://exivatrade.com/) (bieżące aukcje i szczegóły oraz mediany rynkowe)
- [Tibia-Wiki](https://tibia-wiki.com/en/CharacterBazaar) (termin transferu, questy, gemy, charmy, biegłość broni i inne szczegóły według ID, imienia, świata i poziomu)
- [TibiaData](https://api.tibiadata.com/v4/worlds) (dane światów)
- [tibiagram](https://github.com/humbertogontijo/tibiagram/tree/data) (archiwum do modelu wyceny)

## Testy
    python -m unittest -v

Wycena to średnia z 7 modeli (mniej przypadkowych skoków). Duże gemy ważą w punktacji 7 (wcześniej 3).

Karta pokazuje też **przewidywaną cenę na aukcji** (szacunek dla świata postaci). `collector.py` zbiera wyniki wszystkich Elite Knightów od 700 levelu (tabela `market`); model jeszcze z nich nie korzysta.
