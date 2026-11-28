# LandingPageHD
Landing Page pentru HusanuDaniel.ro – carte de vizită, CV și proiecte.

## Structură
- `index.html` + `site/` – site-ul (design „Bento”, static, fără build). Fonturile (`site/fonts/`) și biblioteca de coduri QR (`site/qr.js`, qrcode-generator, MIT) sunt găzduite local.
- `content.json` – **tot conținutul** (profil, experiență, competențe, proiecte, recomandări…); `content.en.json` – textele în engleză.
- `admin/` – pagină de editare optimizată pentru telefon.
- `assets/` – imagini; fișierele încărcate din admin ajung în `assets/uploads/`. CV-urile PDF sunt în `assets/cv/` (`node tools/build-cv.js`).

## Linkuri scurte (pentru statistici)
- `husanudaniel.ro/inel` – inelul NFC (deschide direct cartea de vizită)
- `husanudaniel.ro/in` – linkul din LinkedIn · `husanudaniel.ro/ig` – linkul din Instagram · `husanudaniel.ro/qr` – coduri QR

## Statistici
Cont gratuit pe goatcounter.com (codul ales: `husanudaniel`, setat în `content.json` la `analytics.goatcounter`). Pentru panoul din admin: în GoatCounter, sus în dreapta pe email → fila API → token cu „Read statistics”, apoi îl lipești în admin (rămâne doar pe dispozitiv).
Sursele (inel / LinkedIn / Instagram) apar la „Campaigns”/„Referrers”, iar apăsările (salvează contact, WhatsApp, CV…) ca evenimente `click-…`.
Vizitele tale nu se numără după ce ai deschis o dată `/admin/` pe acel telefon/browser.

## Formular de contact
Mesajele ajung pe emailul din profil prin FormSubmit. La primul mesaj, FormSubmit trimite un email de activare – trebuie confirmat o dată.

## Publicare (GitHub Pages)
1. Repo → **Settings → Pages** → *Deploy from a branch* → `main` / `(root)`.
2. Pentru domeniu propriu: introdu `husanudaniel.ro` la *Custom domain* și adaugă la registrar
   înregistrările DNS indicate de GitHub (A către IP-urile GitHub Pages sau CNAME către `daniad24.github.io`).

## Editare de pe telefon
1. Creează un token: GitHub → Settings → Developer settings → **Fine-grained tokens** →
   *Only select repositories* = acest repo, *Permissions → Contents* = **Read and write**.
2. Deschide `https://husanudaniel.ro/admin/` (nu e legat de nicăieri de pe site, îl deschizi direct), lipește tokenul.
3. Modifică, apasă **Salvează**. Se face un commit în `content.json`, iar site-ul se actualizează în ~1 minut.

### Login cu utilizator și parolă (opțional)
După ce ai intrat o dată cu tokenul, deschide secțiunea **Utilizator și parolă** din admin și setează-le.
Tokenul se salvează **criptat** (AES-GCM, cheie derivată din user + parolă cu PBKDF2) în `admin/auth.json`.
De acum intri doar cu user și parolă. Fișierul e public, deci folosește o parolă lungă și unică.
Dacă uiți parola: intră cu tokenul („Intră cu token GitHub”) și setează alta.

Tokenul rămâne doar în browserul dispozitivului tău. Nu-l partaja. Dacă pierzi telefonul, revocă-l din GitHub.
Branch-ul editat implicit este `main` (se poate schimba la „Setări avansate”).

## Rulare locală
```sh
python3 -m http.server 8000
# http://localhost:8000
```

## Securitate
- Paginile au o politică CSP (în `<meta>`): rulează doar scripturi de pe site și scriptul GoatCounter. Nu adăuga scripturi inline; pune codul în `site/*.js`.
- Admin: tokenul GitHub stă doar în tabul curent (sessionStorage). Cu „Ține-mă minte pe acest dispozitiv” rămâne în browser cel mult 30 de zile. Fără bifă, adminul se blochează după 30 de minute fără activitate.
- Parola de admin: minimum 14 caractere. `admin/auth.json` e public, deci parola e singura protecție a tokenului.
- Tokenul GitHub: fine-grained, doar acest repo, doar „Contents: Read and write”, cu dată de expirare.

## CV-uri PDF
`.github/workflows/cv.yml` regenerează PDF-urile la fiecare schimbare a conținutului. Manual: `node tools/build-cv.js` (cu un server static pe portul 8765).
