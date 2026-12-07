# HYBRID 84

Ett pass i taget. Träningsapp för kettlebell (16 kg, 20 minuter) och lugn löpning.

Cykeln är **Pass A → Löpning → Pass B → Löpning** och pågår utan slutdatum. Den går bara
vidare när ett pass är genomfört, så vilodagar och missade dagar skjuter nästa pass framåt.

- Statisk PWA: `index.html`, `app.js`, `styles.css`, `sw.js`, `manifest.webmanifest`.
- Inget bygge, ingen server, ingen inloggning. All data ligger i webbläsarens localStorage
  på telefonen. Exportera JSON under Inställningar som säkerhetskopia.
- Ikonerna ritas av `node tools/make-icons.mjs`.

## Publicera

GitHub Pages från grenen `main`, mappen `/` (roten). Öppna länken i Safari på iPhone →
Dela → Lägg till på hemskärmen.

Vid ändringar i filerna: höj `CACHE` i `sw.js` så att gamla filer rensas ur cachen.
