#!/usr/bin/env bash
# Uploads the folder made by build.sh to the hosting over FTP with TLS (explicit FTPS, certificate checked), using lftp.
# Usage: FTP_HOST=… FTP_USER=… LFTP_PASSWORD=… bash tools/hostlayer/upload.sh <folder>   [FTP_DIR=public] [FULL=1]
# Only files that changed since the last upload are sent: a list of file fingerprints is kept next to the web root
# (FTP_DIR/../.deploy-manifest-<name>, outside the site). Files that were uploaded before and are gone now are deleted,
# only inside FTP_DIR and only if this script uploaded them. index.html and content.json go up last.
# After uploading, the size of every file sent is checked on the server; the run fails if one is incomplete.
set -euo pipefail
SRC=$(cd "${1:?folder}" && pwd)
DIR=${FTP_DIR:-public}; DIR=${DIR%/}
: "${FTP_HOST:?}" "${FTP_USER:?}" "${LFTP_PASSWORD:?}"
die() { echo "upload: $*" >&2; exit 1; }

# never anything else than the site's own folder
case "$DIR" in ""|/|.|..|*..*|public_html|*/public_html|*public_html/*) die "refusing to upload to '$DIR'";; esac
[[ "$FTP_USER" =~ ^[A-Za-z0-9@._+-]+$ ]] || die "unexpected characters in FTP_USER"
[[ "$FTP_HOST" =~ ^[A-Za-z0-9.-]+(:[0-9]+)?$ ]] || die "FTP_HOST must be a host name (optionally :port), without ftp://"
# the folder must really be the site
for f in index.html content.json site; do [ -e "$SRC/$f" ] || die "$SRC has no $f: nothing uploaded"; done
[ "$(find "$SRC" -type f | wc -l)" -gt 20 ] || die "$SRC looks almost empty: nothing uploaded"

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
sha() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
MAN=".deploy-manifest-$(basename "$DIR")"; PARENT=$(dirname "$DIR"); [ "$PARENT" = . ] && MREMOTE=$MAN || MREMOTE=$PARENT/$MAN
(cd "$SRC" && find . -type f -print | sed 's#^\./##' | LC_ALL=C sort | while IFS= read -r f; do
  [[ "$f" =~ ^[A-Za-z0-9._/@+-]+$ ]] || { echo "upload: unsupported file name: $f" >&2; exit 1; }
  printf '%s  %s\n' "$(sha "$f" | cut -c1-64)" "$f"; done) | LC_ALL=C sort > "$TMP/new"

q() { printf '"%s"' "$1"; } # names are checked above: no quotes or spaces to escape
head_rc() {
  cat <<R
set cmd:fail-exit yes
set net:max-retries 3
set net:timeout 30
set net:reconnect-interval-base 5
set ftp:ssl-force yes
set ftp:ssl-protect-data yes
set ftp:ssl-allow yes
set ssl:verify-certificate yes
set ftp:passive-mode yes
set xfer:use-temp-file yes
set xfer:temp-file-name .up-*
open --env-password -u $(q "$FTP_USER") $(q "ftp://$FTP_HOST")
R
}

# what was uploaded last time (none on the first run, or with FULL=1)
: > "$TMP/old"
if [ "${FULL:-}" != 1 ]; then
  { head_rc; echo "set cmd:fail-exit no"; echo "get $(q "$MREMOTE") -o $(q "$TMP/old.got")"; } > "$TMP/get.lftp"
  lftp -f "$TMP/get.lftp" >/dev/null 2>&1 || true
  [ -s "$TMP/old.got" ] && grep -E '^[0-9a-f]{64}  [A-Za-z0-9._/@+-]+$' "$TMP/old.got" > "$TMP/old" || true
fi
LC_ALL=C sort -o "$TMP/old" "$TMP/old"
LC_ALL=C comm -13 "$TMP/old" "$TMP/new" | cut -c67- > "$TMP/send"
cut -c67- "$TMP/old" | LC_ALL=C sort > "$TMP/oldp"; cut -c67- "$TMP/new" | LC_ALL=C sort > "$TMP/newp"
LC_ALL=C comm -23 "$TMP/oldp" "$TMP/newp" > "$TMP/gone"
grep -vxE 'index\.html|content\.json' "$TMP/send" > "$TMP/first" || true
grep -xE 'content\.json|index\.html' "$TMP/send" | LC_ALL=C sort > "$TMP/last" || true   # content.json, then index.html

{
  head_rc
  echo "mkdir -p -f $(q "$DIR")"
  { grep / "$TMP/send" || true; } | sed 's#/[^/]*$##' | LC_ALL=C sort -u | while IFS= read -r d; do echo "mkdir -p -f $(q "$DIR/$d")"; done
  cat "$TMP/first" "$TMP/last" | while IFS= read -r f; do
    d=$(dirname "$f"); [ "$d" = . ] && o=$DIR || o=$DIR/$d
    echo "put -O $(q "$o") $(q "$SRC/$f")"
  done
  while IFS= read -r f; do echo "rm -f $(q "$DIR/$f")"; done < "$TMP/gone"
} > "$TMP/up.lftp"

echo "upload: $(wc -l < "$TMP/send" | tr -d ' ') changed of $(wc -l < "$TMP/new" | tr -d ' ') files, $(wc -l < "$TMP/gone" | tr -d ' ') to delete, into $DIR/"
lftp -f "$TMP/up.lftp"

# check that every file sent has the right size on the server; only then remember this upload
if [ -s "$TMP/send" ]; then
  { head_rc; xargs -n 40 < "$TMP/send" | while read -r -a g; do printf 'cls -1 --size --block-size=1 -d'; for f in "${g[@]}"; do printf ' %s' "$(q "$DIR/$f")"; done; echo; done; } > "$TMP/check.lftp"
  lftp -f "$TMP/check.lftp" | awk -v d="$DIR/" '{n=$2; sub("^" d, "", n); print n, $1}' | LC_ALL=C sort > "$TMP/remote"
  while IFS= read -r f; do echo "$f $(wc -c < "$SRC/$f" | tr -d ' ')"; done < "$TMP/send" | LC_ALL=C sort > "$TMP/local"
  if ! cmp -s "$TMP/local" "$TMP/remote"; then
    echo "upload: some files are missing or incomplete on the server:" >&2
    LC_ALL=C join -a1 -e '?' -o 0,1.2,2.2 "$TMP/local" "$TMP/remote" | awk '$2!=$3{print "  " $1 ": " $2 " bytes here, " $3 " there"}' >&2
    die "the next run sends them again"
  fi
fi
{ head_rc; echo "put $(q "$TMP/new") -o $(q "$MREMOTE")"; } > "$TMP/man.lftp"
lftp -f "$TMP/man.lftp"
echo "upload: done, all $(wc -l < "$TMP/send" | tr -d ' ') files checked"
