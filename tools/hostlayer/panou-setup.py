#!/usr/bin/env python3
"""Sets up the account of the panel on the server (husanudaniel.ro/panou/). Standard library only.

  python3 tools/hostlayer/panou-setup.py                     username, password, GitHub token, GoatCounter token
                                                              → panou.json (upload it to husanudaniel/private/)
  python3 tools/hostlayer/panou-setup.py --password-only      forgotten password → panou-parola.json (same place)
  python3 tools/hostlayer/panou-setup.py --password-only --disable-2fa   … and turn off the authenticator code

Everything is typed hidden (nothing on screen, nothing in the shell history, nothing in the repo). The file is written
to ~/Desktop/husanudaniel-cheie/ (only you can read it). Upload it with the File Manager into husanudaniel/private/,
then delete it here. Running the full setup again also sets a new password; both end every open session.
"""
import argparse, base64, getpass, hashlib, json, os, secrets, sys, time
from pathlib import Path

ITER = 600_000


def ask(prompt, hidden=True, optional=False):
    while True:
        v = (getpass.getpass(prompt) if hidden else input(prompt)).strip()
        if v or optional:
            return v
        print("  (nu poate fi gol)")


def new_password():
    while True:
        p1 = getpass.getpass("Parola nouă (minim 14 caractere, nu se vede când scrii): ")
        if len(p1) < 14:
            print("  Prea scurtă: minim 14 caractere.")
            continue
        if getpass.getpass("Încă o dată: ") != p1:
            print("  Nu se potrivesc, mai încearcă.")
            continue
        salt = secrets.token_bytes(16)
        h = hashlib.pbkdf2_hmac("sha256", p1.encode(), salt, ITER, 32)
        return {"algo": "pbkdf2-sha256", "iter": ITER, "salt": base64.b64encode(salt).decode(), "hash": base64.b64encode(h).decode()}


def write(out_dir, name, data, force):
    d = Path(os.path.expanduser(out_dir))
    d.mkdir(parents=True, exist_ok=True, mode=0o700)
    f = d / name
    if f.exists() and not force:
        sys.exit(f"{f} există deja. Șterge-l (sau adaugă --force) și rulează din nou.")
    fd = os.open(f, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as fh:
        json.dump(data, fh, indent=2)
        fh.write("\n")
    return f


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--password-only", action="store_true", help="only a new password (forgotten password)")
    p.add_argument("--disable-2fa", action="store_true", help="with --password-only: also turn off the authenticator code")
    p.add_argument("--out", default="~/Desktop/husanudaniel-cheie")
    p.add_argument("--force", action="store_true")
    a = p.parse_args()
    made = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    if a.password_only:
        user = ask("Utilizator (cel de acum): ", hidden=False)
        data = {"user": user, "pass": new_password(), "made": made, "disable_2fa": bool(a.disable_2fa)}
        f = write(a.out, "panou-parola.json", data, a.force)
        print(f"\nGata. Fișierul e în: {f}")
        print("Urcă-l cu File Manager în husanudaniel/private/ (numele rămâne panou-parola.json).")
        print("La prima deschidere a panoului se aplică și dispare singur. Apoi șterge-l și de aici.")
        return
    if a.disable_2fa:
        sys.exit("--disable-2fa merge doar împreună cu --password-only")
    print("Configurare panou husanudaniel.ro/panou/ – nimic din ce scrii la parole și tokenuri nu apare pe ecran.\n")
    user = ask("Utilizator (ce vei scrie la login): ", hidden=False)
    pw = new_password()
    gh = ask("Token GitHub (fine-grained, doar repo-ul LandingPageHD; Contents: Read and write, Actions: Read): ")
    gc = ask("Token GoatCounter (API, doar citire; Enter dacă nu ai): ", optional=True)
    data = {"version": 1, "made": made, "user": user, "pass": pw,
            "github": {"token": gh}, "goatcounter": {"code": "husanudaniel", "token": gc}}
    f = write(a.out, "panou.json", data, a.force)
    print(f"\nGata. Fișierul e în: {f}")
    print("Urcă-l cu File Manager în husanudaniel/private/ (numele rămâne panou.json), apoi șterge-l de aici.")


if __name__ == "__main__":
    main()
