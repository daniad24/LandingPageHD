<?php
/*
 * Receiver for signed uploads of husanudaniel.ro (HostLayer).
 * Installed ONCE by hand as husanudaniel/public/_deploy/index.php (see tools/hostlayer/deploy.py first-time).
 * Uploads can never replace this file, .htaccess, .user.ini or deliver any PHP: only the site's own file types.
 *
 * Request: POST over HTTPS, body = zip, headers
 *   X-HD-Time (unix seconds), X-HD-Nonce (32 hex), X-HD-Action (deploy | rollback | check),
 *   X-HD-Signature = hex HMAC-SHA256(key, "v1\n" time "\n" nonce "\n" action "\n" sha256hex(body))
 * The key is in husanudaniel/private/deploy.key (outside the web root). Without it, every request is refused.
 * Replies are JSON {ok, code, …} with short generic codes, never paths or details.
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
    if (strtolower(explode('/', $p)[0]) === '_deploy') return false;
    $parts = explode('.', strtolower(basename($p)));
    if (count($parts) < 2 || !in_array(end($parts), EXT, true)) return false;
    foreach (array_slice($parts, 1, -1) as $mid) {
        if ($mid === '' || preg_match('/^(ph|cgi|pl$|py|sh|asp|jsp|htm|ht|ini|inc|exe|so$|fcgi|shtm|svgz)/', $mid)) return false;
    }
    return true;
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
    if (file_put_contents("$f.tmp", $data) === false || !rename("$f.tmp", $f)) throw new RuntimeException('write');
}

function ordered(array $paths): array
{
    $rest = array_values(array_diff($paths, LAST));
    sort($rest, SORT_STRING);
    return array_merge($rest, array_values(array_intersect(LAST, $paths)));
}

/* Puts the files of $stage (listed in $new) into the web root, removes what $old had and $new has not.
   Each file is swapped with one rename, so a visitor sees either the old or the new file, never half of one;
   index.html comes last. Before that, the version now online is kept in private/previous for a rollback. */
function apply(string $stage, array $new, array $old, string $pub, string $priv): array
{
    // nothing differs (same package again): keep the previous version as it is, so a rollback still goes one step back
    $same = $new['files'] == $old['files'];
    foreach ($new['files'] as $p => $h) $same = $same && is_file("$pub/$p");
    if ($same) {
        writeAtomic("$priv/deployed.json", json_encode($new, JSON_UNESCAPED_SLASHES));
        return [0, 0];
    }
    // 1. keep the current version (hard links: no copy, the old content survives the rename below)
    $tmp = "$priv/previous.tmp";
    rrm($tmp);
    mkdirs($tmp);
    foreach ($old['files'] as $p => $h) {
        if (!is_file("$pub/$p") || is_link("$pub/$p")) continue;
        mkdirs(dirname("$tmp/$p"));
        if (!@link("$pub/$p", "$tmp/$p") && !copy("$pub/$p", "$tmp/$p")) throw new RuntimeException('snapshot');
    }
    writeAtomic("$tmp/.manifest.json", json_encode($old, JSON_UNESCAPED_SLASHES));
    rrm("$priv/previous");
    if (!rename($tmp, "$priv/previous")) throw new RuntimeException('snapshot');

    // 2. new and changed files, index.html last
    $changed = 0;
    foreach (ordered(array_keys($new['files'])) as $p) {
        if (($old['files'][$p] ?? null) === $new['files'][$p] && is_file("$pub/$p")) continue;
        mkdirs(dirname("$pub/$p"));
        if (is_dir("$pub/$p") || is_link("$pub/$p")) throw new RuntimeException('conflict');
        if (!rename("$stage/$p", "$pub/$p")) throw new RuntimeException('rename');
        @chmod("$pub/$p", 0644);
        $changed++;
    }
    // 3. files that are gone (only ones a deploy put there), then folders left empty
    $removed = 0;
    foreach (array_diff(array_keys($old['files']), array_keys($new['files'])) as $p) {
        if (is_file("$pub/$p") && !is_link("$pub/$p") && @unlink("$pub/$p")) $removed++;
        for ($d = dirname($p); $d !== '.' && $d !== ''; $d = dirname($d)) {
            if (!@rmdir("$pub/$d")) break;   // only succeeds when empty
        }
    }
    writeAtomic("$priv/deployed.json", json_encode($new, JSON_UNESCAPED_SLASHES));
    return [$changed, $removed];
}

function restore(string $pub, string $priv, array $tried): void
{
    // after a failed apply: put back every file of the previous version and drop the new ones it did not have
    $prev = readManifest("$priv/previous/.manifest.json");
    foreach ($prev['files'] as $p => $h) {
        if (!is_file("$priv/previous/$p")) continue;
        @mkdirs(dirname("$pub/$p"));
        @copy("$priv/previous/$p", "$pub/$p.restore") && @rename("$pub/$p.restore", "$pub/$p");
    }
    foreach (array_diff(array_keys($tried), array_keys($prev['files'])) as $p) @unlink("$pub/$p");
    @writeAtomic("$priv/deployed.json", json_encode($prev, JSON_UNESCAPED_SLASHES));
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
    || !in_array($a, ['deploy', 'rollback', 'check'], true) || !preg_match('/^[0-9a-f]{64}$/D', $sig)) fail(400, 'bad-request');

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

$current = readManifest("$PRIV/deployed.json");

if ($a === 'check') {
    reply(200, 'ready', [
        'php' => PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION,
        'zip' => class_exists('ZipArchive'),
        'post_max_size' => ini_get('post_max_size'),
        'memory_limit' => ini_get('memory_limit'),
        'public_writable' => is_writable($PUB),
        'version' => $current['version'],
        'files' => count($current['files']),
        'rollback' => is_file("$PRIV/previous/.manifest.json"),
    ]);
}

$stage = "$PRIV/staging";
rrm($stage);

if ($a === 'rollback') {
    $prev = readManifest("$PRIV/previous/.manifest.json");
    if (!$prev['files']) fail(409, 'no-previous');
    try {
        mkdirs($stage);
        foreach ($prev['files'] as $p => $h) {
            mkdirs(dirname("$stage/$p"));
            if (!copy("$PRIV/previous/$p", "$stage/$p")) throw new RuntimeException('copy');
        }
        [$changed, $removed] = apply($stage, $prev, $current, $PUB, $PRIV);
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
        if (!preg_match('#^([A-Za-z0-9_@+-][A-Za-z0-9._@+-]*/)+$#D', $name) || stripos($name, '_deploy/') === 0) $bad = 'bad-path';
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

try {
    [$changed, $removed] = apply($stage, $new, $current, $PUB, $PRIV);
} catch (Throwable) {
    restore($PUB, $PRIV, $new['files']);
    rrm($stage);
    fail(500, 'apply-failed-restored');
}
rrm($stage);
logline('deployed', "version={$new['version']} files=" . count($new['files']) . " changed=$changed removed=$removed");
reply(200, 'deployed', ['version' => $new['version'], 'files' => count($new['files']), 'changed' => $changed, 'removed' => $removed]);
