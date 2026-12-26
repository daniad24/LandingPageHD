# lbuchs/WebAuthn – copiat neschimbat

- Sursa: https://github.com/lbuchs/WebAuthn
- Versiunea: v2.2.0 (commit 20adb4a240), licență MIT (vezi LICENSE)
- Arhiva verificată: sha256 `fe06ea9f0f24e1f3de66dacdeb35222d964667bcefa242daceaa5058b8ab6eeb`
- Copiat doar `src/` + LICENSE. Nu modifica fișierele: la actualizare, înlocuiește tot folderul și schimbă rândurile de mai sus.

Cum îl folosește panoul (`lib/passkey.php`):
- doar formatul de atestare `none` (nu se descarcă certificate, nu se scriu fișiere temporare);
- originea se verifică întâi de panou, cu lista exactă (`RP_ORIGINS` din `core.php`), pentru că biblioteca acceptă orice subdomeniu;
- verificarea utilizatorului (Face ID, amprentă, PIN) e obligatorie la creare și la intrare;
- provocarea (challenge) e păstrată de panou, o singură folosire, 2 minute;
- cine deține un passkey și contorul de semnături le ține panoul.
