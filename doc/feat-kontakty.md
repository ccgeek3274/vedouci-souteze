# Kontakty

Záložka **Kontakty** (`/c/:id/kontakty`, hned za Družstvy): kontakty všech družstev pohromadě a e-maily ke zkopírování
do pole adresy při rozesílání zpravodaje nebo konkrétního e-mailu.

## Rozhodnutí
- Pole *Adresy* = e-maily vybraných družstev a rolí oddělené `, ` (Gmail, Thunderbird i Outlook to při vložení
  rozdělí). Tlačítko *Kopírovat* (Clipboard API) a *Otevřít v poště* (`mailto:` s adresami v Komu).
- Výběr: role (kapitán, zástupce, komunikace, rozhodčí; výchozí všechny) a zaškrtnutí družstev v tabulce
  (výchozí aktivní, náhradní nezaškrtnutá); *Všechna* = aktivní, *Žádné*. Výběr se neukládá.
- Adresy bez duplicit (bez ohledu na velikost písmen), neplatné / prázdné se přeskočí (`shared/mail.ts`, `teamEmails`).
  Vybraná družstva bez e-mailu ve vybraných rolích se vyjmenují.
- Kontakty se tu jen zobrazují, upravují se na stránce družstva (ikona u názvu).
- Stejné pole příjemců (všechny role, aktivní družstva) má karta *Rozeslání e-mailem* zpravodaje z kola
  (`doc/feat-zpravodaj-kola.md`).

## Kód
`web/src/pages/competition/Contacts.tsx`, `web/src/components/CopyField.tsx`, `shared/mail.ts`, test `shared/__tests__/mail.test.ts`.
