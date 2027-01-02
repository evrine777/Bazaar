# Bazaar Hunter

Monitor i wycena Elite Knightów z Tibia Char Bazaar, z myślą o transferze na Celestę.
Bez ręcznego wpisywania danych.

## Automat na GitHub Actions
Skany idą co ok. 30 minut: po każdym przebiegu **Bazaar Hunter Live** (`hunter-live.yml`) budzik `hunter-timer.yml` czeka na **Wait timer** środowiska `co-30-minut` (Settings → Environments, wartość 25) i startuje następny. Harmonogram o :00 i :30 jest zapasem, który wznawia łańcuch, bo GitHub często opóźnia lub pomija takie starty. Skan startuje też po zmianach kodu skanera. Nagłówek pokazuje godzinę skanu i po rozwinięciu jego wiek. Aktywna karta sprawdza aktualizacje co 5 minut. Sekret DISCORD_WEBHOOK_URL pozostaje w GitHub Actions. Alerty i dzienne podsumowanie Discord są włączone w `alerts.json`. Zmiany bidów dotyczą rankingu wybranego w `settings.json` i aukcji z `watch_ids`. Poprzedni workflow Bazaar Hunter jest wyłączony.

| Plik | Rola |
|---|---|
| `live_feed.py` | publiczne aktualne aukcje i szczegóły Exiva Trade |
| `monitor.py` | wycena i alerty Discord |
| `state.py` | zachowanie historii i ostatniego poprawnego data.json w gałęzi bazaar-data |
| `alerts.json` | progi alertów |

## Dashboard
[Bazaar Hunter](https://evrine777.github.io/Bazaar/) korzysta z GitHub Pages (folder `docs`) i czyta skany z gałęzi `bazaar-data`. Osobna kopia w Sites wymaga oddzielnej aktualizacji kodu. Na własnym komputerze skopiuj pliki `data.json`, `flips.json` i `flip-results.json` do `docs/` i uruchom `python -m http.server -d docs`.

### Aktualizacje aplikacji na iPhonie

Panel sprawdza na GitHub Pages aktualny plik `index.html` po uruchomieniu, powrocie na ekran i po kliknięciu „Odśwież”. Nowa wersja może przeładować stronę automatycznie, jeśli użytkownik nie edytuje danych. Podczas pracy wyświetla przycisk aktualizacji. Nie czyści danych lokalnych, zachowuje zakładkę i nie wymaga usuwania ikony. Przy publikowaniu zmian kodu zwiększ wersję `?v=` odpowiedniego pliku JS/CSS w `docs/index.html`.

### Wybór skilla EK

Przełącznik nad rankingiem pokazuje liczbę aktywnych aukcji przed lokalnymi filtrami. Domyślnie otwiera się **Axe 123+**. Widok **Sword 120+** zachowuje wcześniejszy zakres skanera. Radar domyślnie szuka skilla 123+ w obu profilach. Zmiana broni nie kasuje ustawień charmów, boss points, budżetu, obserwowanych ani porównania. Panel pamięta wybór na urządzeniu.

Skaner pobiera dwie osobne listy, sprawdza rzeczywiste wartości obu skilli i zapisuje jedną historię bidów na aukcję. Model dostaje dwie oddzielne cechy. Sprzedaże porównawcze, przedziały błędu i korekta dla mocnych EK są dobierane według skilla. Punktacja stosuje tę samą krzywą i wagę z `weights.json` (`sword`) dokładnie raz. W `data.json` pole `auctions` zachowuje widok Sword. Pola `axe_auctions` i `axe_market` zawierają widok Axe i jego rynek.

W `settings.json` pola `min_axe` i `min_sword` określają zakres skanowania. Pole `weapon` (`axe` lub `sword`) steruje Discordem. Przełączanie na telefonie jest lokalne. Flipy mają niezależne filtry.

### Radar i ustawienia

[Radar](https://evrine777.github.io/Bazaar/#radar) pokazuje trzy pierwsze propozycje, aukcje kończące się do 6 godzin, nowości i zmiany bidów w ciągu 24 godzin. Radar uwzględnia budżet z transferem. Pozostałe filtry rankingu są niezależne. Domyślne preferencje „Mój EK” to poziom 800–900, wybrany skill 123+ i 10 000 charm points. Przy takim samym werdykcie i dopasowaniu rozstrzygają najpierw boss points. Brak questu na liście wymaga sprawdzenia nagrody. Profil nie zmienia prognoz.

W [Ustawieniach](https://evrine777.github.io/Bazaar/#settings) możesz otwierać Radar na start, zapisać wyszukiwanie i pobrać prywatną kopię JSON. Zawiera m.in. budżet, obserwowane, profile, lokalne wyceny i transakcje. Zapis dotyczy jednej przeglądarki. Plik jest niezaszyfrowany. Nie publikuj go w repozytorium. Import łączy obserwowane i profile, chroni nowsze transakcje i sprawdza ID, nazwę oraz koniec aukcji przy wycenach. Publiczny `settings.json` steruje skanerem i Discordem.

### Flipy

- [Trwające](https://evrine777.github.io/Bazaar/#flipy) pokazują wejście, wycenę, limit zakupu i symulację odsprzedaży. Maksymalny zakup to niższa z kwot budżetu i przychodu po prowizji, wystawieniu, pozostałych kosztach i odjęciu wymaganego zysku. Domyślna podstawa to Q1. Można wybrać medianę. Q3 to górny kwartyl, a najwyższa zaobserwowana sprzedaż jest podana osobno po rozwinięciu. Odsetek z kupcem pokazujemy od 10 porównywalnych aukcji. Niesprzedane oferty nie podbijają wyceny.
- [Zakończone](https://evrine777.github.io/Bazaar/#flipy/wyniki) przechowują wyniki do 14 dni. Historia zaczyna się od skanów dostępnych przy wdrożeniu. `flip_results.py` zapisuje ostatnią dostępną wycenę sprzed końca do SQLite. Wyniki weryfikuje z Exiva Trade i miejscowego archiwum tibiagram. Sprawdza do 16 wyników online na przebieg, więc część czeka. Po trzech dniach bez potwierdzenia pozostaje „Bez wyniku”. Zniknięcie z listy albo ostatni bid nie ustalają finału. Limit jest symulacją według bieżących ustawień. Finał plus 1 TC nie gwarantuje wygranej. Przy aukcji bez ofert symulacja używa minimum.
- [Moje flipy](https://evrine777.github.io/Bazaar/#flipy/moje) to lokalny rejestr potwierdzonych przez użytkownika zakupów. Wpisz cenę zakupu, cel netto, liczbę wystawień i koszty dodatkowe. Cena na zero i cena na cel uwzględniają 50 TC za wystawienie i prowizję 12% zaokrąglaną w dół. Dopiero uzupełnienie faktycznej ceny odsprzedaży wlicza transakcję do łącznego zysku. Rejestr nie składa ofert ani nie łączy się z kontem w grze.

### Sprawdzian wyceny

[Rynek](https://evrine777.github.io/Bazaar/#market) porównuje zapisane prognozy ze sprzedażami. Wybierz okres i grupę postaci. Osobny test porównuje mediany podobnych sprzedaży na wspólnej próbie, z użyciem wyłącznie wcześniejszych dni. Wariant ważony pozostaje eksperymentem. Zasięg dodatkowego zbioru danych EK i braki opisów są pokazane osobno.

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

- Ranking w domyślnej kolejności dzieli aukcje na **Warto licytować**, **W cenie rynkowej**, **Do sprawdzenia** i **Poza limitem**. Filtry i sortowanie są w rozwijanej sekcji nad listą.
- Panel pokazuje wartość na świecie postaci i szacowaną wartość na Celeście. Limit bidu i różnica do wyceny liczą się od niższej z nich. Wartość po przeniesieniu to szacunek modelu, nie cena transakcji.
- **Limit bidu** uwzględnia wycenę, margines bezpieczeństwa i wybrany transfer oraz nie przekracza dostępnego progu rynkowego. Gdy budżet po odjęciu transferu jest niższy, to on wyznacza limit. **Zapas** to limit pomniejszony o ostatni bid lub minimum.
- **Okazje** wymagają dodatniego zapasu, świeżej ceny, potwierdzonego kosztu transferu i odpowiednich danych. Wycena ponad 15% wyższa od mediany podobnych sprzedaży wymaga sprawdzenia. Cena może mieć do 4 godzin, w ostatnich 6 godzinach do 90 minut, a w ostatniej godzinie do 30 minut. Nowe okazje na Discordzie wymagają dodatkowo 45 punktów w aktualnej konfiguracji. **Do 24 h** filtruje po końcu aukcji. **Express** pokazuje postacie, które po zakupie wymagają droższego transferu. W trybie oczekiwania ta sama grupa ma nazwę **Czekanie**.
- Widok listy i kart, filtry, obserwowane i budżet są zapisywane lokalnie. Odświeżenie strony pobiera ostatni zapisany skan. Nie wywołuje nowego przebiegu na GitHubie.
- Po zakończeniu aukcji **Brak wyniku** oznacza brak potwierdzonej sprzedaży, anulowania lub informacji o braku ofert. W takim przypadku panel nie podaje ceny końcowej.
- Alerty o postaciach bez wyceny mają oddzielne oznaczenie **Do sprawdzenia**. Dotychczasowe progi w `alerts.json` pozostają bez zmian.

## Testy

Uruchom `python -m unittest -q` oraz `for f in tests/*.cjs; do node "$f" || exit 1; done`. Dane historyczne sprawdzisz przez `node tests/flip-log.cjs flip-results.json`. Aby sprawdzić też wszystkie widoki na danych konkretnego skanu, wywołaj `node tests/dashboard.cjs data.json`. Testy widoków nie wysyłają wiadomości i nie wymagają danych logowania.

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

Ocena premiuje wybrany skill od 120 (od 124 dużo wyżej), level od 700 (im wyższy tym lepiej, 800+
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
Dla levelu 700-1100 i wybranego skilla 115+ dochodzi druga korekta z dwóch ostatnich testów wstecznych
(sprawdzenie 26.12.2026, n=579: typowy błąd 13,5% → 12,0%, zawyżenia o ponad 20% z 26% do 18%).

**Sprawdzian wyceny:** skaner zapamiętuje ostatnią wycenę przed końcem aukcji i po zakończeniu
zestawia ją z ceną sprzedaży (zakładka Rynek). Karta aukcji pokazuje też mediany podobnych
postaci. Gdy nasza kwota jest ponad 15% wyższa od sprzedanych, zapas jest oznaczony jako niepewny.
Cechy modelu to level, sword, axe, magic, shielding, charm, boss, promotion points, animus, mounty, outfity,
achievement points, charm expansion, prey slot, weekly expansion, gemy (w tym greater), fragmenty,
proficiencies, mastery, tiery przedmiotów, rzeczy ze store, świat.

Wyceny **nie ma**, gdy: brakuje levelu, wybranego skilla, charm lub boss; level jest poza 400-1500; jest mniej niż
3 porównywalne sprzedaże z 180 dni (level ±40, wybrany skill ±2, charm ±2500); model różni się od ich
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
