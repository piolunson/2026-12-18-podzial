# Podział

Wspólny rachunek na kilka osób: pozycje, wspólne dania, napiwek i kto komu oddaje.

Działa w przeglądarce, bez konta i bez internetu. Szkic zostaje w `localStorage` na tym urządzeniu — nic nie jest wysyłane.

**Wersja live:** https://piolunson.github.io/2026-12-18-podzial/

## Jak działa

1. Dodaj osoby przy stole.
2. Wpisz pozycje z paragonu i zaznacz, kogo dotyczą.
3. Dolicz napiwek procentem albo kwotą. Wskaż, kto zapłacił całość.
4. Skopiuj rozliczenie i wklej je na czacie.

Kwoty liczone są w groszach. Pozycja dzieli się po równo, a reszta groszy trafia do pierwszych osób na liście. Napiwek procentowy rozkłada się proporcjonalnie do tego, co kto zamówił. Suma udziałów zawsze zgadza się z rachunkiem.

Opcja „Udziały w pełnych złotych” zaokrągla kwoty do złotówki metodą największej reszty. Suma po zaokrągleniu może różnić się o grosze — różnica jest pokazana wprost.

Przycisk „Przykład” wstawia krótki rachunek (pizza, wino, kawa), żeby dało się sprawdzić liczby bez wpisywania.

## API

Brak. Aplikacja nie korzysta z zewnętrznego API.

## Pliki

- `index.html` — treść
- `style.css` — wygląd
- `script.js` — liczenie i zapis szkicu

## Licencja

MIT
