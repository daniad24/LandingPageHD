#!/usr/bin/env python3
"""Signed HTTPS upload of husanudaniel.ro to HostLayer (no FTP). Standard library only.

  deploy.py pack  <site-folder> <out.zip> [--version TEXT]   zip of the site (made by build.sh) + version.txt
  deploy.py send  <site.zip>                                upload it; then check version.txt on the site
  deploy.py rollback                                        put back the version that was online before the last upload
  deploy.py check                                           ask the receiver what it can do (PHP limits, zip, version)
  deploy.py pull-content <repo-folder>                      copy the content the panel saved on the server into the repo folder;
                                                            prints changed=true|false (also to $GITHUB_OUTPUT)
  deploy.py first-time <site-folder> <out.zip>              zip to upload ONCE with the File Manager (no key inside)
  deploy.py panou-package <out.zip>                         the panel (husanudaniel/public/panou/), to upload ONCE (no secret inside)
  deploy.py new-key [--repo OWNER/NAME] [--url URL] [--out FOLDER]
                                                            new key: stored as GitHub secret DEPLOY_KEY and written to
                                                            FOLDER/deploy.key for the server, never shown

send / rollback / check read DEPLOY_URL (https://…/_deploy/) and DEPLOY_KEY from the environment, never from the
command line. The receiver is tools/hostlayer/server/deploy.php; the signature is
hex HMAC-SHA256(key, "v1\\n" time "\\n" nonce "\\n" action "\\n" sha256hex(body)).
"""
import argparse, hashlib, hmac, io, json, os, re, secrets, stat, subprocess, sys, time, urllib.error, urllib.request, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXT = {"html", "css", "js", "json", "webp", "jpg", "jpeg", "png", "svg", "ico", "mp4", "woff2", "pdf", "xml", "txt"}
STORED = {"webp", "jpg", "jpeg", "png", "mp4", "woff2", "pdf", "ico"}  # already compressed
NAME = re.compile(r"^[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*(/[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*)*$")
RISKY_MID = re.compile(r"^(ph|cgi|pl$|py|sh|asp|jsp|htm|ht|ini|inc|exe|so$|fcgi|shtm|svgz)")
FIXED_TIME = (2020, 1, 1, 0, 0, 0)


def die(msg):
    print(f"deploy: {msg}", file=sys.stderr)
    sys.exit(1)


def ok_path(p):
    """Same rule as the receiver: plain names, no dotfiles or '..', not _deploy, an allowed extension."""
    if len(p) > 200 or not NAME.match(p) or p.split("/")[0].lower() in ("_deploy", "panou"):
        return False
    parts = p.rsplit("/", 1)[-1].lower().split(".")
    return len(parts) >= 2 and parts[-1] in EXT and all(m and not RISKY_MID.match(m) for m in parts[1:-1])


def site_files(folder):
    root = Path(folder)
    for need in ("index.html", "content.json", "site"):
        if not (root / need).exists():
            die(f"{folder} has no {need}: nothing done")
    files = sorted(str(p.relative_to(root)).replace(os.sep, "/") for p in root.rglob("*") if p.is_file() or p.is_symlink())
    bad = [p for p in files if (root / p).is_symlink() or not ok_path(p)]
    if bad:
        die("these files cannot go on the server: " + ", ".join(bad[:10]))
    if len(files) < 20:
        die(f"{folder} looks almost empty: nothing done")
    return root, files


def add(z, arc, data, mode=0o644, when=FIXED_TIME):
    info = zipfile.ZipInfo(arc, when)
    info.external_attr = (stat.S_IFREG | mode) << 16
    info.compress_type = zipfile.ZIP_STORED if arc.rsplit(".", 1)[-1].lower() in STORED else zipfile.ZIP_DEFLATED
    z.writestr(info, data)


def cmd_pack(a):
    root, files = site_files(a.folder)
    files = [f for f in files if f != "version.txt"]
    with zipfile.ZipFile(a.out, "w") as z:
        for f in files:
            add(z, f, (root / f).read_bytes())
        add(z, "version.txt", (a.version or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())) + "\n")
    print(f"deploy: {len(files) + 1} files, {os.path.getsize(a.out) / 1048576:.1f} MB in {a.out}")


def env_target():
    url, key = os.environ.get("DEPLOY_URL", "").strip(), os.environ.get("DEPLOY_KEY", "").strip()
    if not url or not key:
        die("DEPLOY_URL and DEPLOY_KEY must be set in the environment")
    if not re.fullmatch(r"[0-9a-f]{64,128}", key):
        die("DEPLOY_KEY has the wrong format (it should be the 64 characters made by new-key)")
    insecure = os.environ.get("HD_TEST_INSECURE") == "1"  # local tests only: plain http to 127.0.0.1
    if not url.startswith("https://") and not (insecure and re.match(r"^http://(127\.0\.0\.1|localhost)[:/]", url)):
        die("DEPLOY_URL must start with https://")
    if "/_deploy" not in url:
        die("DEPLOY_URL should be the receiver's address, ending in /_deploy/")
    return url, key, insecure


def signed(action, body=b""):
    url, key, insecure = env_target()
    t, nonce = str(int(time.time())), secrets.token_hex(16)
    msg = f"v1\n{t}\n{nonce}\n{action}\n{hashlib.sha256(body).hexdigest()}".encode()
    headers = {"X-HD-Time": t, "X-HD-Nonce": nonce, "X-HD-Action": action, "User-Agent": "hd-deploy/1",
               "X-HD-Signature": hmac.new(key.encode(), msg, hashlib.sha256).hexdigest(),
               "Content-Type": "application/zip" if body else "application/octet-stream"}
    if insecure:
        headers["X-Forwarded-Proto"] = "https"
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            status, raw = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, raw = e.code, e.read()
    except urllib.error.URLError as e:
        die(f"could not reach the receiver ({type(e.reason).__name__})")
    text = raw.decode("utf-8", "replace")
    try:  # the reply is the last line; PHP may print a warning before it (e.g. a body over post_max_size)
        res = json.loads(text[text.rindex('{"ok"'):])
    except ValueError:
        res = {"ok": False, "code": f"http-{status}-not-json"}
    return status, res


def show(res):
    return " ".join(f"{k}={v}" for k, v in res.items() if k != "ok")


def site_origin():
    return os.environ["DEPLOY_URL"].split("/_deploy", 1)[0]


def verify(version):
    """Reads version.txt on the site itself (not the receiver) until it shows what was sent."""
    url = site_origin() + "/version.txt"
    seen = None
    for attempt in range(6):
        try:
            req = urllib.request.Request(f"{url}?check={secrets.token_hex(4)}", headers={"Cache-Control": "no-cache", "User-Agent": "hd-deploy/1"})
            if os.environ.get("HD_TEST_INSECURE") == "1":
                req.add_header("X-Forwarded-Proto", "https")
            with urllib.request.urlopen(req, timeout=30) as r:
                seen = r.read(200).decode("utf-8", "replace").strip()
            if seen == version:
                print(f"deploy: the site shows version {version}")
                return
        except (urllib.error.URLError, OSError) as e:
            seen = f"error {type(e).__name__}"
        time.sleep(5)
    die(f"uploaded, but {url} shows '{seen}' instead of '{version}'")


def cmd_send(a):
    body = Path(a.zip).read_bytes()
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        version = z.read("version.txt").decode().strip()
    status, res = signed("deploy", body)
    if not res.get("ok"):
        die(f"the server refused the upload (HTTP {status}): {show(res)}")
    print(f"deploy: server says {show(res)}")
    if not a.no_verify:
        verify(version)


def cmd_rollback(a):
    status, res = signed("rollback")
    if not res.get("ok"):
        die(f"rollback refused (HTTP {status}): {show(res)}")
    print(f"deploy: server says {show(res)}")
    if not a.no_verify and res.get("version"):
        verify(res["version"])


def cmd_check(a):
    status, res = signed("check")
    print(f"deploy: HTTP {status} {show(res)}")
    if not res.get("ok"):
        sys.exit(1)


UPLOAD = re.compile(r"^assets/uploads/[A-Za-z0-9][A-Za-z0-9._-]*$")


def fetch_upload(p, want):
    url = f"{site_origin()}/{p}?h={want[:16]}"  # the hash in the address: never an old copy from the CDN
    req = urllib.request.Request(url, headers={"User-Agent": "hd-deploy/1"})
    if os.environ.get("HD_TEST_INSECURE") == "1":
        req.add_header("X-Forwarded-Proto", "https")
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read(26 * 1024 * 1024)
    except (urllib.error.URLError, OSError) as e:
        die(f"could not read {p} ({type(e).__name__}): nothing was changed")
    if hashlib.sha256(data).hexdigest() != want:
        die(f"{p} does not match its hash: nothing was changed")
    return data


def cmd_pull_content(a):
    """Everything is read and checked first; only then is the folder changed."""
    root = Path(a.folder)
    if not (root / "content.json").is_file() or not (root / "tools").is_dir():
        die(f"{a.folder} is not the repo folder")
    status, res = signed("content")
    if not res.get("ok"):
        die(f"the server did not give its content (HTTP {status}): {res.get('code')}")
    if res.get("owner") != "server":
        die("the panel has not taken over the content on the server yet: nothing to copy")
    texts = {}
    for f in ("content.json", "content.en.json"):
        try:
            ok = isinstance(json.loads(res[f]), dict)
        except (KeyError, TypeError, ValueError):
            ok = False
        if not ok:
            die(f"{f} from the server is not valid: nothing was changed")
        texts[f] = res[f].encode()
    if not isinstance(json.loads(res["content.json"]).get("projects"), list):
        die("content.json from the server has no projects: nothing was changed")
    theirs = res.get("uploads")
    if not isinstance(theirs, dict) or any(not UPLOAD.match(p) or not ok_path(p) or not re.fullmatch(r"[0-9a-f]{64}", str(h)) for p, h in theirs.items()):
        die("the list of files from the server is not valid: nothing was changed")
    folder = root / "assets" / "uploads"
    ours = {f"assets/uploads/{f.name}": f for f in folder.glob("*") if f.is_file() and not f.name.startswith(".")} if folder.is_dir() else {}
    new = {p: fetch_upload(p, h) for p, h in theirs.items()
           if p not in ours or hashlib.sha256(ours[p].read_bytes()).hexdigest() != h}
    gone = [p for p in ours if p not in theirs]
    try:
        stamp = json.loads((root / "assets/cv/build.json").read_text())
    except (OSError, ValueError):
        stamp = {}
    version = hashlib.sha256(texts["content.json"] + b"\0" + texts["content.en.json"]).hexdigest()[:16]
    changed = bool(new or gone) or stamp.get("source") != "server" or stamp.get("content") != version \
        or any((root / f).read_bytes() != t for f, t in texts.items() if (root / f).exists()) or not (root / "content.en.json").exists()
    if changed:
        folder.mkdir(parents=True, exist_ok=True)
        for p, data in {**texts, **new}.items():
            (root / p).write_bytes(data)
        for p in gone:
            ours[p].unlink()
    print(f"deploy: content {version}, {len(new)} new files, {len(gone)} removed")
    line = f"changed={'true' if changed else 'false'}"
    print(line)
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as fh:
            fh.write(line + "\n")


def cmd_first_time(a):
    root, files = site_files(a.folder)
    files = [f for f in files if f != "version.txt"]
    srv = HERE / "server"
    manifest = {"version": "first-time", "files": {}}
    with zipfile.ZipFile(a.out, "w") as z:
        for f in files:
            data = (root / f).read_bytes()
            manifest["files"][f] = hashlib.sha256(data).hexdigest()
            add(z, f"husanudaniel/public/{f}", data)
        manifest["files"]["version.txt"] = hashlib.sha256(b"first-time\n").hexdigest()
        add(z, "husanudaniel/public/version.txt", "first-time\n")
        add(z, "husanudaniel/public/.htaccess", (srv / "public.htaccess").read_bytes())
        add(z, "husanudaniel/public/.user.ini", (srv / "user.ini").read_bytes())
        add(z, "husanudaniel/public/_deploy/index.php", (srv / "deploy.php").read_bytes())
        add(z, "husanudaniel/private/.htaccess", (srv / "private.htaccess").read_bytes())
        add(z, "husanudaniel/private/deployed.json", json.dumps(manifest, separators=(",", ":")))
    print(f"deploy: first-time package with {len(files) + 1} site files, {os.path.getsize(a.out) / 1048576:.1f} MB in {a.out}")
    print("        it has no key: put deploy.key into husanudaniel/private/ yourself (deploy.py new-key makes it)")


def cmd_panou_package(a):
    src = HERE / "server" / "panou"
    files = sorted(p for p in src.rglob("*") if p.is_file() and p.name != ".DS_Store")
    with zipfile.ZipFile(a.out, "w") as z:
        for p in files:
            # the real time, not FIXED_TIME: PHP's opcache notices a changed .php by its date, so an update
            # unpacked over the old files with the same date would keep running the old code
            add(z, "husanudaniel/public/panou/" + str(p.relative_to(src)).replace(os.sep, "/"), p.read_bytes(), when=time.localtime(p.stat().st_mtime)[:6])
    print(f"deploy: panel package with {len(files)} files in {a.out}")
    print("        no secret inside: the account comes from panou-setup.py (private/panou.json)")


def cmd_new_key(a):
    out = Path(os.path.expanduser(a.out))
    target = out / "deploy.key"
    if target.exists() and not a.force:
        die(f"{target} already exists (use --force to make a new key)")
    key = secrets.token_hex(32)
    out.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(key + "\n")
    # gh reads the value from standard input: it never appears on a command line or on screen
    r = subprocess.run(["gh", "secret", "set", "DEPLOY_KEY", "--repo", a.repo], input=key, text=True, capture_output=True)
    if r.returncode != 0:
        target.unlink()
        die("could not save DEPLOY_KEY on GitHub (is `gh` logged in?). Nothing was kept.")
    if a.url:
        if not a.url.startswith("https://") or "/_deploy" not in a.url:
            die("--url should look like https://<address>/_deploy/  (the key was saved; run again with --force only if you want a new one)")
        r = subprocess.run(["gh", "secret", "set", "DEPLOY_URL", "--repo", a.repo], input=a.url, text=True, capture_output=True)
        if r.returncode != 0:
            die("DEPLOY_KEY was saved, but DEPLOY_URL could not be")
    print(f"Saved on GitHub: DEPLOY_KEY{' and DEPLOY_URL' if a.url else ''} ({a.repo}).")
    print(f"The same key for the server is in: {target}")
    print("Upload that file with the File Manager into husanudaniel/private/ (name: deploy.key), then delete it here.")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = p.add_subparsers(dest="cmd", required=True)
    x = s.add_parser("pack"); x.add_argument("folder"); x.add_argument("out"); x.add_argument("--version")
    x.set_defaults(fn=cmd_pack)
    x = s.add_parser("send"); x.add_argument("zip"); x.add_argument("--no-verify", action="store_true"); x.set_defaults(fn=cmd_send)
    x = s.add_parser("rollback"); x.add_argument("--no-verify", action="store_true"); x.set_defaults(fn=cmd_rollback)
    x = s.add_parser("check"); x.set_defaults(fn=cmd_check)
    x = s.add_parser("first-time"); x.add_argument("folder"); x.add_argument("out"); x.set_defaults(fn=cmd_first_time)
    x = s.add_parser("pull-content"); x.add_argument("folder"); x.set_defaults(fn=cmd_pull_content)
    x = s.add_parser("panou-package"); x.add_argument("out"); x.set_defaults(fn=cmd_panou_package)
    x = s.add_parser("new-key"); x.add_argument("--repo", default="daniad24/LandingPageHD"); x.add_argument("--url")
    x.add_argument("--out", default="~/Desktop/husanudaniel-cheie"); x.add_argument("--force", action="store_true")
    x.set_defaults(fn=cmd_new_key)
    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
