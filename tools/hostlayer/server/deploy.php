<?php
/*
 * Receiver for signed uploads of husanudaniel.ro (HostLayer).
 * Installed ONCE by hand as husanudaniel/public/_deploy/index.php (see tools/hostlayer/deploy.py first-time).
 * Uploads can never replace this file, .htaccess, .user.ini or deliver any PHP: only the site's own file types.
 *
 * Request: POST over HTTPS, body = zip, headers
 *   X-HD-Time (unix seconds), X-HD-Nonce (32 hex), X-HD-Action (deploy | rollback | check | content),
 *   X-HD-Signature = hex HMAC-SHA256(key, "v1\n" time "\n" nonce "\n" action "\n" sha256hex(body))
 * The key is in husanudaniel/private/deploy.key (outside the web root). Without it, every request is refused.
 * Replies are JSON {ok, code, …} with short generic codes, never paths or details. When an upload or rollback fails:
 *   snapshot-failed = nothing was changed; …-failed-restored = the site is exactly as before (checked by hash);
 *   …-failed-partial = some files could not be put back (logged; the snapshot stays in private/previous).
 * Once the panel has saved something (private/content-owner.json exists), content.json, content.en.json and
 * assets/uploads/ belong to this server: an upload or a rollback never writes, replaces or deletes them.
 */
declare(strict_types=1);

const MAX_BODY  = 48 * 1024 * 1024;   // zip as sent
const MAX_FILES = 3000;
const MAX_FILE  = 25 * 1024 * 1024;   // one file, unpacked
const MAX_TOTAL = 150 * 1024 * 1024;  // whole site, unpacked
const MAX_SKEW  = 300;                // seconds
const EXT = ['html', 'css', 'js', 'json', 'webp', 'jpg', 'jpeg', 'png', 'svg', 'ico', 'mp4', 'woff2', 'pdf', 'xml', 'txt'];
const LAST = ['content.en.json', 'content.json', 'index.html'];  // written last, in this order

$PUB  = dirname(__DIR__);
$PRIV = dirname($PUB) . '/private';

function reply(int $status, string $code, array $extra = []): never
{
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Robots-Tag: noindex, nofollow');
    }
    echo json_encode(['ok' => $status < 300, 'code' => $code] + $extra, JSON_UNESCAPED_SLASHES), "\n";
    exit;
}

function logline(string $code, string $more = ''): void
{
    global $PRIV;
    if (!is_dir($PRIV)) return;
    $f = "$PRIV/deploy.log";
    if (@filesize($f) > 256 * 1024) @rename($f, "$f.1");
    $ip = preg_replace('/[^0-9a-fA-F.:]/', '', (string)($_SERVER['REMOTE_ADDR'] ?? '-'));
    @file_put_contents($f, gmdate('Y-m-d\TH:i:s\Z') . " $ip $code" . ($more !== '' ? " $more" : '') . "\n", FILE_APPEND | LOCK_EX);
}

function fail(int $status, string $code, array $extra = []): never
{
    logline($code);
    reply($status, $code, $extra);
}

function bytes(string $v): int
{
    $v = trim($v);
    if ($v === '' || $v === '-1') return -1;
    $n = (int)$v;
    return match (strtolower(substr($v, -1))) { 'g' => $n << 30, 'm' => $n << 20, 'k' => $n << 10, default => $n };
}

/* A path the site may contain: plain names, no dot at the start of any part (so no "..", no dotfiles), no "_deploy",
   last extension from EXT, and no part in the middle of a name that a server could run (x.php.html). */
function okPath(string $p): bool
{
    if (strlen($p) > 200 || !preg_match('#^[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*(/[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*)*$#D', $p)) return false;
    if (in_array(strtolower(explode('/', $p)[0]), ['_deploy', 'panou'], true)) return false;   // installed by hand, never by an upload
    $parts = explode('.', strtolower(basename($p)));
    if (count($parts) < 2 || !in_array(end($parts), EXT, true)) return false;
    foreach (array_slice($parts, 1, -1) as $mid) {
        if ($mid === '' || preg_match('/^(ph|cgi|pl$|py|sh|asp|jsp|htm|ht|ini|inc|exe|so$|fcgi|shtm|svgz)/', $mid)) return false;
    }
    return true;
}

/* what the panel owns after its first save */
function isContent(string $p): bool
{
    $p = strtolower($p);
    return $p === 'content.json' || $p === 'content.en.json' || str_starts_with($p, 'assets/uploads/');
}

/* Waits for a save that is just being written; from here to the end of the request the panel cannot write. */
function lockContent(): void
{
    global $PRIV;
    static $keep = null;
    $keep = @fopen("$PRIV/content.lock", 'c');
    if (!$keep || !flock($keep, LOCK_EX)) fail(500, 'private-not-writable');
}

function serverOwnsContent(): bool
{
    global $PRIV;
    clearstatcache();
    return file_exists("$PRIV/content-owner.json");
}

function withoutContent(array $m): array
{
    $m['files'] = array_filter($m['files'], fn($p) => !isContent((string)$p), ARRAY_FILTER_USE_KEY);
    return $m;
}

function rrm(string $d): void
{
    if (is_link($d) || is_file($d)) { @unlink($d); return; }
    if (!is_dir($d)) return;
    foreach (scandir($d) as $e) if ($e !== '.' && $e !== '..') rrm("$d/$e");
    @rmdir($d);
}

function mkdirs(string $d): void
{
    if (!is_dir($d) && !@mkdir($d, 0755, true) && !is_dir($d)) throw new RuntimeException('mkdir');
}

function readManifest(string $f): array
{
    $m = is_file($f) ? json_decode((string)file_get_contents($f), true) : null;
    $files = is_array($m['files'] ?? null) ? $m['files'] : [];
    return ['version' => is_string($m['version'] ?? null) ? $m['version'] : '',
            'files' => array_filter($files, fn($h, $p) => is_string($p) && okPath($p) && is_string($h), ARRAY_FILTER_USE_BOTH)];
}

function writeAtomic(string $f, string $data): void
{
    if (@file_put_contents("$f.tmp", $data) === false || !@rename("$f.tmp", $f)) {
        if (is_file("$f.tmp")) @unlink("$f.tmp");
        throw new RuntimeException('write');
    }
}

function ordered(array $paths): array
{
    $rest = array_values(array_diff($paths, LAST));
    sort($rest, SORT_STRING);
    return array_merge($rest, array_values(array_intersect(LAST, $paths)));
}

final class Failed extends RuntimeException
{
    public function __construct(public readonly string $why) { parent::__construct($why); }
}

/* Puts the files of $stage (listed in $new) into the web root and removes the files $old had and $new has not.
   1. Snapshot: every file this run will touch, plus the whole version now online, is linked (or copied) into
      private/previous.tmp and checked by hash; then it becomes private/previous, while the older previous waits in
      private/previous.old. If this step fails, nothing at all has changed: code snapshot-failed.
   2. Each new or changed file is swapped in with one rename (a visitor gets the old or the new file, never half),
      index.html last; then the files that are gone are removed. Every step is written to a journal.
   3. deployed.json is written (atomically).
   If 2 or 3 fails, exactly the journaled steps are undone from the snapshot and every touched file is compared by
   hash with what was there before: <kind>-failed-restored when all matches, <kind>-failed-partial when not (then the
   snapshot is kept in private/previous so nothing is lost). Returns [changed, removed]. */
function apply(string $stage, array $new, array $old, string $pub, string $priv, string $kind): array
{
    $put = [];
    foreach (ordered(array_keys($new['files'])) as $p) {
        if (($old['files'][$p] ?? null) !== $new['files'][$p] || !is_file("$pub/$p")) $put[] = $p;
    }
    $gone = array_values(array_filter(array_diff(array_keys($old['files']), array_keys($new['files'])),
        fn($p) => is_file("$pub/$p") && !is_link("$pub/$p")));
    if (!$put && !$gone) {   // same version again: keep previous as it is, so a rollback still goes one step back
        try { writeAtomic("$priv/deployed.json", json_encode($new, JSON_UNESCAPED_SLASHES)); } catch (Throwable) {}
        return [0, 0];
    }

    // 1. snapshot
    $tmp = "$priv/previous.tmp";
    $prev = "$priv/previous";
    $aside = "$priv/previous.old";
    $pre = [];   // path => sha256 before this run, or null when the file did not exist
    try {
        rrm($tmp);
        rrm($aside);
        if (file_exists($tmp) || file_exists($aside)) throw new RuntimeException('leftover');
        mkdirs($tmp);
        foreach (array_unique(array_merge(array_keys($old['files']), $put)) as $p) {
            $src = "$pub/$p";
            if (!is_file($src) || is_link($src)) { $pre[$p] = null; continue; }
            mkdirs(dirname("$tmp/$p"));
            if (!@link($src, "$tmp/$p") && !@copy($src, "$tmp/$p")) throw new RuntimeException('copy');
            $h = hash_file('sha256', "$tmp/$p");
            if ($h === false || $h !== hash_file('sha256', $src)) throw new RuntimeException('verify');
            $pre[$p] = $h;
        }
        writeAtomic("$tmp/.manifest.json", json_encode($old, JSON_UNESCAPED_SLASHES));
        if (is_dir($prev) && !@rename($prev, $aside)) throw new RuntimeException('aside');
        if (!@rename($tmp, $prev)) {
            if (is_dir($aside) && !@rename($aside, $prev)) logline('previous-lost');
            throw new RuntimeException('swap');
        }
    } catch (Throwable) {
        rrm($tmp);
        throw new Failed('snapshot-failed');
    }

    // 2. + 3.
    $journal = [];
    try {
        foreach ($put as $p) {
            mkdirs(dirname("$pub/$p"));
            if (is_dir("$pub/$p") || is_link("$pub/$p")) throw new RuntimeException('conflict');
            if (!@rename("$stage/$p", "$pub/$p")) throw new RuntimeException('rename');
            $journal[] = $p;
            @chmod("$pub/$p", 0644);
        }
        foreach ($gone as $p) {
            if (!@unlink("$pub/$p")) throw new RuntimeException('unlink');
            $journal[] = $p;
        }
        writeAtomic("$priv/deployed.json", json_encode($new, JSON_UNESCAPED_SLASHES));
    } catch (Throwable) {
        $left = undo($journal, $pre, $pub, $prev);
        dropEmptyDirs(array_keys(array_filter($pre, fn($h) => $h === null)), $pub);
        if ($left) {
            logline("$kind-failed-partial", 'not-restored=' . count($left) . ' of ' . count($journal));
            throw new Failed("$kind-failed-partial");   // snapshot stays in private/previous, older one in previous.old
        }
        rrm($prev);                                       // the version online is the same as before: so is previous
        if (is_dir($aside) && !@rename($aside, $prev)) logline('previous-lost');
        throw new Failed("$kind-failed-restored");
    }
    dropEmptyDirs($gone, $pub);
    rrm($aside);
    return [count($put), count($gone)];
}

/* Undoes the journaled steps, newest first, from the snapshot; returns the paths that do not match their hash from before. */
function undo(array $journal, array $pre, string $pub, string $snap): array
{
    foreach (array_reverse($journal) as $p) {
        $dst = "$pub/$p";
        if ($pre[$p] === null) {
            if (is_file($dst)) @unlink($dst);
            continue;
        }
        $tmp = dirname($dst) . '/.restore-' . basename($dst);
        if (@copy("$snap/$p", $tmp) && @rename($tmp, $dst)) continue;
        @unlink($tmp);
    }
    $left = [];
    foreach ($journal as $p) {
        $now = is_file("$pub/$p") ? hash_file('sha256', "$pub/$p") : null;
        if ($now !== $pre[$p]) $left[] = $p;
    }
    return $left;
}

function dropEmptyDirs(array $paths, string $pub): void
{
    foreach ($paths as $p) {
        for ($d = dirname($p); $d !== '.' && $d !== ''; $d = dirname($d)) {
            if (!@rmdir("$pub/$d")) break;   // only succeeds when empty
        }
    }
}

// ---------------------------------------------------------------- request checks
ignore_user_abort(true);
@set_time_limit(300);

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') reply(405, 'method');
$https = (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off')
      || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https'
      || (string)($_SERVER['SERVER_PORT'] ?? '') === '443';
if (!$https) fail(403, 'https-required');

$key = is_readable("$PRIV/deploy.key") ? trim((string)file_get_contents("$PRIV/deploy.key")) : '';
if (!preg_match('/^[0-9a-f]{64,128}$/D', $key)) fail(503, 'not-configured');

$t   = (string)($_SERVER['HTTP_X_HD_TIME'] ?? '');
$n   = (string)($_SERVER['HTTP_X_HD_NONCE'] ?? '');
$a   = (string)($_SERVER['HTTP_X_HD_ACTION'] ?? '');
$sig = strtolower((string)($_SERVER['HTTP_X_HD_SIGNATURE'] ?? ''));
if (!preg_match('/^\d{9,11}$/D', $t) || !preg_match('/^[0-9a-f]{32}$/D', $n)
    || !in_array($a, ['deploy', 'rollback', 'check', 'content'], true) || !preg_match('/^[0-9a-f]{64}$/D', $sig)) fail(400, 'bad-request');

$len = $_SERVER['CONTENT_LENGTH'] ?? '';
if (!is_numeric($len)) fail(411, 'length-required');
$len = (int)$len;
if ($len > MAX_BODY) fail(413, 'too-large');
$phpLimit = bytes((string)ini_get('post_max_size'));
if ($phpLimit > 0 && $len > $phpLimit) fail(413, 'php-post-limit', ['post_max_size' => ini_get('post_max_size')]);

$body = (string)file_get_contents('php://input', false, null, 0, MAX_BODY + 1);
if (strlen($body) !== $len) fail(400, 'body-incomplete');

$msg = "v1\n$t\n$n\n$a\n" . hash('sha256', $body);
if (!hash_equals(hash_hmac('sha256', $msg, $key), $sig)) fail(403, 'bad-signature');
if (abs(time() - (int)$t) > MAX_SKEW) fail(403, 'stale');

// one run at a time; a nonce is accepted once
$lock = @fopen("$PRIV/deploy.lock", 'c');
if (!$lock) fail(500, 'private-not-writable');
if (!flock($lock, LOCK_EX | LOCK_NB)) fail(409, 'busy');
$seenFile = "$PRIV/deploy-nonces.json";
$seen = is_file($seenFile) ? (json_decode((string)file_get_contents($seenFile), true) ?: []) : [];
$seen = array_filter($seen, fn($ts) => is_int($ts) && $ts > time() - 3 * MAX_SKEW);
if (isset($seen[$n])) fail(409, 'replay');
$seen[$n] = time();
try { writeAtomic($seenFile, json_encode($seen)); } catch (Throwable) { fail(500, 'private-not-writable'); }

lockContent();
$owned = serverOwnsContent();
$current = readManifest("$PRIV/deployed.json");
if ($owned) $current = withoutContent($current);

if ($a === 'check') {
    reply(200, 'ready', [
        'php' => PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION,
        'zip' => class_exists('ZipArchive'),
        'post_max_size' => ini_get('post_max_size'),
        'memory_limit' => ini_get('memory_limit'),
        'public_writable' => is_writable($PUB),
        'version' => $current['version'],
        'files' => count($current['files']),
        'content_owner' => $owned ? 'server' : 'repo',
        'rollback' => is_file("$PRIV/previous/.manifest.json"),
        // what the panel (/panou/) needs
        'sqlite' => class_exists('PDO') && in_array('sqlite', PDO::getAvailableDrivers(), true),
        'gd_webp' => function_exists('imagewebp'),
        'curl' => function_exists('curl_init'),
        'openssl' => function_exists('openssl_verify'),   // passkeys
        'fileinfo' => function_exists('finfo_buffer'),
        'mail' => function_exists('mail'),
    ]);
}

// what the site shows now, for the workflow that makes the PDFs and project pages (all of it is public anyway)
if ($a === 'content') {
    if (is_file("$PRIV/content-pending.json")) fail(409, 'busy');
    $ro = @file_get_contents("$PUB/content.json");
    $en = is_file("$PUB/content.en.json") ? @file_get_contents("$PUB/content.en.json") : "{}\n";
    if ($ro === false || $en === false) fail(500, 'no-content');
    $uploads = [];
    foreach (glob("$PUB/assets/uploads/*") ?: [] as $f) {
        $p = 'assets/uploads/' . basename($f);
        if (is_file($f) && !is_link($f) && okPath($p)) $uploads[$p] = hash_file('sha256', $f);
    }
    reply(200, 'content', ['owner' => $owned ? 'server' : 'repo', 'content.json' => $ro, 'content.en.json' => $en, 'uploads' => (object)$uploads]);
}

$stage = "$PRIV/staging";
rrm($stage);

if ($a === 'rollback') {
    $prev = readManifest("$PRIV/previous/.manifest.json");
    if (!$prev['files']) fail(409, 'no-previous');
    // that version may be from a time when the content was not in the uploads: then the content of now stays as it is
    $keep = $owned || !isset($prev['files']['content.json']);
    if ($keep) {
        $prev = withoutContent($prev);
        if (!$prev['files']) fail(409, 'no-previous');
    }
    try {   // a copy, so that the swap below never consumes the files of private/previous
        mkdirs($stage);
        foreach ($prev['files'] as $p => $h) {
            mkdirs(dirname("$stage/$p"));
            if (!@copy("$PRIV/previous/$p", "$stage/$p") || hash_file('sha256', "$stage/$p") !== $h) throw new RuntimeException('copy');
        }
    } catch (Throwable) {
        rrm($stage);
        fail(500, 'rollback-not-started');
    }
    if ($keep) $prev['files'] += array_filter($current['files'], fn($p) => isContent((string)$p) && is_file("$PUB/$p"), ARRAY_FILTER_USE_KEY);
    try {
        [$changed, $removed] = apply($stage, $prev, $current, $PUB, $PRIV, 'rollback');
    } catch (Failed $e) {
        rrm($stage);
        fail(500, $e->why);
    } catch (Throwable) {
        rrm($stage);
        fail(500, 'rollback-failed');
    }
    rrm($stage);
    logline('rolled-back', "version={$prev['version']} changed=$changed removed=$removed");
    reply(200, 'rolled-back', ['version' => $prev['version'], 'changed' => $changed, 'removed' => $removed]);
}

// ---------------------------------------------------------------- deploy: check the package, then unpack it
if (!class_exists('ZipArchive')) fail(500, 'no-zip');
$zipPath = "$PRIV/incoming.zip";
if (file_put_contents($zipPath, $body) !== $len) fail(500, 'private-not-writable');
unset($body);
$z = new ZipArchive();
if ($z->open($zipPath, ZipArchive::CHECKCONS) !== true) { @unlink($zipPath); fail(400, 'bad-zip'); }

$entries = [];
$lower = [];
$total = 0;
$bad = null;
if ($z->numFiles < 1 || $z->numFiles > MAX_FILES) $bad = 'file-count';
for ($i = 0; $bad === null && $i < $z->numFiles; $i++) {
    $st = $z->statIndex($i);
    $name = (string)($st['name'] ?? '');
    if ($name !== '' && str_ends_with($name, '/')) {               // a folder entry: only checked
        if (!preg_match('#^([A-Za-z0-9_@+-][A-Za-z0-9._@+-]*/)+$#D', $name) || stripos($name, '_deploy/') === 0 || stripos($name, 'panou/') === 0) $bad = 'bad-path';
        continue;
    }
    if (!okPath($name)) { $bad = 'bad-path'; break; }
    if ($z->getExternalAttributesIndex($i, $os, $attr) && $os === ZipArchive::OPSYS_UNIX && (($attr >> 16) & 0170000) === 0120000) { $bad = 'symlink'; break; }
    if (isset($lower[strtolower($name)])) { $bad = 'duplicate'; break; }
    if ($st['size'] > MAX_FILE) { $bad = 'file-too-large'; break; }
    if (($total += $st['size']) > MAX_TOTAL) { $bad = 'too-large-unpacked'; break; }
    $lower[strtolower($name)] = true;
    $entries[$name] = $i;
}
if ($bad === null && (!isset($entries['index.html'], $entries['content.json'])
        || !array_filter(array_keys($entries), fn($p) => str_starts_with($p, 'site/')))) $bad = 'incomplete';
if ($bad !== null) { $z->close(); @unlink($zipPath); fail(400, $bad); }

$new = ['version' => '', 'files' => []];
try {
    mkdirs($stage);
    foreach ($entries as $p => $i) {
        mkdirs(dirname("$stage/$p"));
        $in = $z->getStream($p);
        $out = fopen("$stage/$p", 'xb');
        if (!$in || !$out) throw new RuntimeException('unpack');
        $copied = stream_copy_to_stream($in, $out, MAX_FILE + 1);
        fclose($in);
        fclose($out);
        if ($copied !== $z->statIndex($i)['size']) throw new RuntimeException('unpack');
        $new['files'][$p] = hash_file('sha256', "$stage/$p");
    }
} catch (Throwable) {
    $z->close(); @unlink($zipPath); rrm($stage);
    fail(400, 'bad-zip');
}
$z->close();
@unlink($zipPath);
if (!is_array(json_decode((string)file_get_contents("$stage/content.json"), true))) { rrm($stage); fail(400, 'bad-content'); }
$new['version'] = isset($new['files']['version.txt']) ? substr(trim((string)file_get_contents("$stage/version.txt")), 0, 80) : '';
$new['time'] = gmdate('Y-m-d\TH:i:s\Z');
if ($owned) $new = withoutContent($new);   // they stay in the staging folder, which is thrown away

try {
    [$changed, $removed] = apply($stage, $new, $current, $PUB, $PRIV, 'deploy');
} catch (Failed $e) {
    rrm($stage);
    fail(500, $e->why);
} catch (Throwable) {
    rrm($stage);
    fail(500, 'deploy-failed');
}
rrm($stage);
logline('deployed', "version={$new['version']} files=" . count($new['files']) . " changed=$changed removed=$removed");
reply(200, 'deployed', ['content' => $owned ? 'kept' : 'uploaded', 'version' => $new['version'], 'files' => count($new['files']), 'changed' => $changed, 'removed' => $removed]);
