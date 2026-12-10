# HYBRID 84

Ett pass i taget. Träningsapp för kettlebell (16 och 20 kg, 20 minuter, Push/Pull/Legs) och löpning. Vikt och reps loggas per övning, och progressionen visas under Statistik.

Cykeln är **Pass A (bröst, axlar, triceps) → Löpning → Pass B (rygg, biceps, mage) → Löpning → Pass C (ben, säte) → Löpning** och pågår utan slutdatum. Den går bara
vidare när ett pass är genomfört, så vilodagar och missade dagar skjuter nästa pass framåt.

- Statisk PWA: `index.html`, `app.js`, `styles.css`, `sw.js`, `manifest.webmanifest`.
- Inget bygge, ingen server, ingen inloggning. All data ligger i webbläsarens localStorage
  på telefonen. Exportera JSON under Inställningar som säkerhetskopia.
- Ikonerna ritas av `node tools/make-icons.mjs`.

## Coach-synk (valfri)

Under Inställningar → *Synk med Garmin-coach* kan varje användare koppla appen till sitt eget
**privata** GitHub-repo (t.ex. `användarnamn/Hybrid84-data`) med en fine-grained token som bara
har *Contents: Read and write* på det repot. Token sparas bara på enheten.

- Appen laddar upp sin data till `app/hybrid84.json`.
- Appen hämtar `garmin/daily.json`, `garmin/activities.json` och `rapporter/latest.json`,
  som skrivs av Garmin-coachen på datorn, och visar dem under fliken **Coach**.
- Ingen användardata ligger i det här (publika) repot.

## Publicera

GitHub Pages från grenen `main`, mappen `/` (roten). Öppna länken i Safari på iPhone →
Dela → Lägg till på hemskärmen.

Vid ändringar i filerna: höj `CACHE` i `sw.js` så att gamla filer rensas ur cachen.
