#!/usr/bin/env bash
# Builds the folder that goes on the hosting (HostLayer): only what the site serves, taken from git (tracked files only).
# The server's own files (.htaccess, .user.ini, _deploy/) are not in it: they are installed once by hand (deploy.py first-time).
# Usage, from the repo root: bash tools/hostlayer/build.sh <empty-or-new-folder>
# Not copied: CLAUDE.md, README.md, tools/, designs/, .github/, CNAME, .gitignore (and anything else not listed below).
set -euo pipefail
OUT=${1:?folder}
cd "$(git rev-parse --show-toplevel)"
ALLOW=(index.html 404.html content.json content.en.json robots.txt sitemap.xml 'googleef*.html'
       site assets admin proiecte inel ig in qr recomandare)
# Once /panou/ replaces the old admin on the hosting: set NO_ADMIN=1 in deploy.yml (and turn on the /admin/ → /panou/
# redirect in public.htaccess). Not on yet: the GitHub Pages admin keeps working either way.
if [ "${NO_ADMIN:-}" = 1 ]; then KEEP=(); for x in "${ALLOW[@]}"; do [ "$x" = admin ] || KEEP+=("$x"); done; ALLOW=("${KEEP[@]}"); fi
[ -e "$OUT" ] && [ -n "$(ls -A "$OUT")" ] && { echo "build: $OUT is not empty" >&2; exit 1; }
mkdir -p "$OUT"
git ls-files -z -- "${ALLOW[@]}" | tar --null -T - -cf - | tar -xf - -C "$OUT"
# here the contact form is received by the panel (/panou/), not by FormSubmit: site/more.js reads this
perl -pi -e 's/(<meta charset=[^>]*>)/$1\n<meta name="contact-form" content="server">/i' "$OUT/index.html"
grep -q 'name="contact-form"' "$OUT/index.html" || { echo "build: contact-form not set" >&2; exit 1; }
for f in index.html content.json site/app.js 404.html; do [ -s "$OUT/$f" ] || { echo "build: $f missing" >&2; exit 1; }; done
echo "build: $(find "$OUT" -type f | wc -l | tr -d ' ') files, $(du -sh "$OUT" | cut -f1) in $OUT"
