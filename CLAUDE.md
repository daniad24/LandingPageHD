# husanudaniel.ro – ghid pentru Claude (și pentru oricine lucrează în repo)

Site personal de CV / prezentare / carte de vizită pentru **Daniel Husanu**, la https://husanudaniel.ro. Static (GitHub Pages, ramura `main`, fără build). Utilizatorul vorbește română: răspunde în română, scurt, fără jargon. Nu e un site de vânzări.

## Reguli care contează
- **Nu scrie niciodată** parole, tokenuri (GitHub, GoatCounter), cheia API sau numere de telefon private în cod, commit-uri, PR-uri sau chat. Telefonul din `content.json` e un placeholder generic și așa rămâne până îl schimbă Daniel din admin.
- **Lucrează pe ramura ta și deschide pull request.** Nu da push direct pe `main`. Nu face merge decât dacă utilizatorul cere explicit.
- **Nu rescrie istoricul și nu face force-push.** Istoricul a fost curățat o dată (numărul de telefon scos); dacă ai un clon vechi, fă `git fetch` și `git reset --hard origin/main`, nu merge.
- **Fără scripturi inline.** Pagina are Content-Security-Policy (`<meta>` în `index.html`, `admin/index.html`, `404.html`): doar scripturi de pe site (+ `gc.zgo.at` pe site). Pune codul în `site/*.js`. Dacă adaugi un serviciu extern nou, trebuie trecut și în CSP.
- `/admin/` și `/designs/` sunt interzise în `robots.txt`. Fișierul `googleef…html` (verificare Google) nu se șterge.
- Performanță: animă doar `transform` și `opacity`, fără blur în animații (țintă ~16,7 ms/cadru). Respectă „mișcare redusă”.
- Mobile first. Tema urmează telefonul, cu buton ☀︎/☾; RO/EN cu buton.

## Cum e făcut
- `index.html` – pagina principală (SEO, CSP, structura). Logica e în `site/app.js`.
- `site/` – `shared.js` (helperi, încărcare conținut, îmbinare RO/EN, filtrul `hidden`), `glass.js/css` (piesele de design, temă, dicționar RO/EN `DICT`), `wow.js/css` (intro, înclinare 3D, carduri extinse, „Acum” live, bule competențe, confetti), `more.js/css` (carte de vizită NFC, QR, recomandări, formular, statistici), `plus.js/css` (linie de timp la experiență, numele care apare literă cu literă, căutare rapidă Ctrl+K / ⌘K / „/”), `fonts.css` + `fonts/` (Inter local), `qr.js` (qrcode-generator, MIT), `theme.js`, `demo.js` (clipurile animate ale proiectelor).
- `content.json` – **tot conținutul** în română. `content.en.json` – doar ce diferă în engleză; listele de obiecte se potrivesc **după poziție**: dacă adaugi/muți un proiect, fă la fel în ambele fișiere.
- Studiu de caz: la click pe proiect se deschide pagina lui (`wow.js` → `projectPage`). În `details`, un paragraf care începe cu o etichetă scurtă („Problema: …”, „Ce am construit: …”, „Rezultat: …”) devine capitol numerotat; la fel în engleză. Fiecare proiect are link propriu: `/#proiect/<nume-fara-diacritice>` (ex. `#proiect/monitor-spitale`); „Proiectul următor” trece la următorul proiect vizibil.
- Proiecte: câmpuri `hidden` (nu se afișează nicăieri, rămâne salvat) și `featured` (caruselul se deschide centrat pe el și nu se mai rotește singur).
- Telefonul din prima secțiune (`t.photo` + `showcase()` în `glass.js`): prima captură din `gallery` a fiecărui proiect vizibil, cel `featured` primul. Atingere = deschide proiectul (`GLASS.onShot`, legat în `app.js`); glisare, puncte sau săgeți = alt ecran, apoi rotirea automată așteaptă 8 s.
- Demo animat: câmpul `demo` al proiectului (MP4 de telefon, fără sunet, ideal < 600 KB) apare primul în galeria de capturi și pornește singur când e pe ecran. Primul cadru stă lângă el, cu același nume (`steto-demo.mp4` → `steto-demo.webp`). La „mișcare redusă” apare doar cadrul + buton de pornire. PDF-ul îl ignoră.
- `admin/` – editor pentru telefon: scrie în `content.json` prin API-ul GitHub. Login cu utilizator + parolă (tokenul GitHub criptat în `admin/auth.json`, parolă ≥ 14 caractere), „ține-mă minte” 30 de zile, blocare după 30 min fără activitate. Filele: Panou (statistici GoatCounter, linkuri scurte, QR), Conținut, Cont.
- Pagini proprii pentru proiecte: `proiecte/<slug>/` (RO) și `proiecte/<slug>/en/`, cu imagine de previzualizare `assets/og/<slug>.jpg` (1200×630) și `sitemap.xml`. Sunt **generate** de `node tools/build-pages.js` (nu le edita de mână); workflow-ul le refăce la fiecare schimbare de conținut.
- Portofoliu PDF: șablon `designs/portfolio/` → `assets/cv/Daniel-Husanu-Portofoliu-RO.pdf` / `-Portfolio-EN.pdf`, generat de `tools/build-cv.js` odată cu CV-ul. Link sub caruselul de proiecte.
- Previzualizare: `husanudaniel.ro/?preview` arată și secțiunea `approach` când e marcată `hidden` și activează easter egg-ul („camera secretă”: 5 atingeri pe poza mică din bara de sus sau tastezi „daniel”). Fără `?preview`, vizitatorii nu le văd. „Cum abordez o problemă” (`approach`) e publică din 26 dec. 2026; se ascunde din nou cu `approach.hidden: true`.
- Carte de vizită (`/inel`, `?card`): card 3D care intră de jos, se înclină și se întoarce la atingere (spate: cod QR).
- Linkuri scurte (pagini mici de redirecționare): `/inel` (NFC, deschide cartea de vizită), `/ig`, `/in`, `/qr`; marchează sursa vizitei pentru statistici.
- `404.html`, `sitemap.xml`, `robots.txt`, `assets/` (poze în WebP; încărcările din admin ajung în `assets/uploads/`).
- CV PDF: șablon `designs/cv/` → `assets/cv/*.pdf`. Un workflow (`.github/workflows/cv.yml`, `ubuntu-24.04`) regenerează CV-ul, portofoliul, paginile proiectelor și sitemap-ul la fiecare schimbare de conținut. Manual: `node tools/build-cv.js` (cu un server static pe portul 8765) și `node tools/build-pages.js`.
- Atenție la nume de clase CSS: `.go` (săgeata din carduri), `.t`, `.in` sunt deja folosite global.
- Statistici: GoatCounter, codul `husanudaniel` (în `content.json` → `analytics`). Browserele cu blocker de reclame nu sunt numărate. `?gcdebug=1` arată diagnosticul pe ecran. Browserul în care s-a deschis adminul nu se numără (buton de test în Panou).

## Cum testezi
- Server local: `python3 -m http.server 8765` în rădăcina repo-ului.
- Playwright cu Chromium din `/opt/pw-browsers/chromium`. Pentru statistici/formular folosește un nume de gazdă care nu e `localhost` (ex. `--host-resolver-rules="MAP husanudaniel.test 127.0.0.1"`) și simulează (stub) serviciile externe (GoatCounter, FormSubmit, Open-Meteo, api.github.com). Sandbox-ul nu are acces la site-urile reale.
- Testează pe telefon (390 px) și desktop (1360 px), în RO și EN, în temă luminoasă și întunecată. Verifică să nu apară erori CSP în consolă.
- GitHub: folosește `gh api` (REST). Publicarea Pages durează ~1 minut după merge.

## Stare actuală
Gata: design Bento, studii de caz + pagini proprii pe proiect, portofoliu PDF, linie de timp, căutare Ctrl+K, carte de vizită 3D, RO/EN, temă, admin cu panou, carte de vizită NFC, QR, formular de contact (FormSubmit), recomandări (tile ascuns cât timp nu există citate), statistici, SEO + Google Search Console, CSP, fonturi locale, 404, CV auto.
Proiecte afișate: EtaPro Cleaning, **Monitor spitale** (featured, în mijloc), StetoApp, Garaj (aplicație privată: doar date demo în capturi și clip). Sanitas CAR există, dar e `hidden`.

## Deschis / de făcut
- Date provizorii: telefon (generic), email `contact@husanudaniel.ro`, 0 recomandări, titlul postului de la AlfaTrust.
- FormSubmit cere o confirmare prin email la primul mesaj.
- În previzualizare, așteaptă decizia lui Daniel: easter egg-ul.
- Idei: statistici pe `stats.husanudaniel.ro` (DNS), tile cu certificări/cursuri, Europass.
- Nu acum: vibrații (haptics), PWA (inelele NFC duc doar la site).
