# LandingPageHD
Landing Page pentru HusanuDaniel.ro – carte de vizită, CV și proiecte.

## Structură
- `index.html` + `site/` – site-ul (design „Bento”, static, fără build). Fonturile (`site/fonts/`) și biblioteca de coduri QR (`site/qr.js`, qrcode-generator, MIT) sunt găzduite local.
- `content.json` – **tot conținutul** (profil, experiență, competențe, proiecte, recomandări…); `content.en.json` – textele în engleză.
- `tools/hostlayer/` – adminul (`server/panou/`, la `/panou/`) și urcarea pe hosting.
- `assets/` – imagini; fișierele încărcate din panou ajung în `assets/uploads/`. CV-urile PDF sunt în `assets/cv/` (`node tools/build-cv.js`).

## Linkuri scurte (pentru statistici)
- `husanudaniel.ro/inel` – inelul NFC (deschide direct cartea de vizită)
- `husanudaniel.ro/in` – linkul din LinkedIn · `husanudaniel.ro/ig` – linkul din Instagram · `husanudaniel.ro/qr` – coduri QR

## Statistici
Cont gratuit pe goatcounter.com (codul ales: `husanudaniel`, setat în `content.json` la `analytics.goatcounter`). Pentru statisticile din panou: în GoatCounter, sus în dreapta pe email → fila API → token cu „Read statistics”, apoi îl pui în panou, la „Cont”.
Sursele (inel / LinkedIn / Instagram) apar la „Campaigns”/„Referrers”, iar apăsările (salvează contact, WhatsApp, CV…) ca evenimente `click-…`.

## Formular de contact
Mesajele ajung în panou, la „Mesaje”, și pe e-mail.

## Publicare
Site-ul e pe HostLayer. După fiecare merge în `main`, GitHub Actions urcă singur codul (`.github/workflows/deploy.yml`). O dată pe oră, `content.yml` copiază aici textele salvate din panou și reface PDF-urile și paginile proiectelor. Detalii în `CLAUDE.md`.

## Editare de pe telefon
Deschide `https://husanudaniel.ro/panou/` și intră cu passkey sau parolă. Ce salvezi apare imediat pe site; „Istoric” păstrează versiunile vechi. Parolă uitată: `python3 tools/hostlayer/panou-setup.py --password-only`, apoi încarci fișierul în `husanudaniel/private/`.

## Rulare locală
```sh
python3 -m http.server 8000
# http://localhost:8000
```

## Securitate
- Paginile au o politică CSP (în `<meta>`): rulează doar scripturi de pe site și scriptul GoatCounter. Nu adăuga scripturi inline; pune codul în `site/*.js`.
- Adminul nu folosește token GitHub. Contul, cheile și mesajele stau pe hosting, în `husanudaniel/private/`, care nu e public.
- Parola de admin: minimum 14 caractere. Fără „Ține-mă minte”, panoul se blochează după 30 de minute fără activitate.

## CV-uri PDF
`.github/workflows/cv.yml` regenerează PDF-urile la fiecare schimbare a conținutului. Manual: `node tools/build-cv.js` (cu un server static pe portul 8765).
