<?php
/* Panou (admin on the server): shared pieces. Everything secret lives in husanudaniel/private/, never here. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

const IDLE = 1800;                       // seconds without activity before the session ends (not remembered)
const DEVICE_DAYS = 30;                  // "Ține-mă minte": how long a device stays signed in
const SESSION_MAX = DEVICE_DAYS * 86400;
const REAUTH = 300;                      // a sensitive action needs a passkey or the password from the last 5 minutes
const CHALLENGE_TTL = 120;               // a passkey challenge is single-use and lives 2 minutes
const COOKIE = '__Secure-panou';         // the session: ends with the browser (no expiry)
const DEVICE_COOKIE = '__Secure-panou-device';   // "Ține-mă minte": random token, stored hashed, new one at every use
const KNOWN_COOKIE = '__Secure-panou-known';     // a browser that signed in before (no e-mail notice from it)
const CHALLENGE_COOKIE = '__Secure-panou-wa';    // which passkey ceremony this browser is in
const PATH = '/panou/';
/* Passkeys belong to husanudaniel.ro, so one made on test.husanudaniel.ro keeps working on husanudaniel.ro.
   Every subdomain could ask for them, so only these exact origins are accepted (checked before the library). */
const RP_ID = 'husanudaniel.ro';
const RP_ORIGINS = ['https://husanudaniel.ro', 'https://test.husanudaniel.ro'];
const MAIL_FROM = 'no-reply@husanudaniel.ro';

final class ApiError extends RuntimeException
{
    public function __construct(public readonly string $why, public readonly int $status = 400, public readonly array $extra = [])
    {
        parent::__construct($why);
    }
}

function cfg(): array
{
    static $c = null;
    if ($c === null) {
        $f = PRIV . '/panou.json';
        $c = is_readable($f) ? (json_decode((string)file_get_contents($f), true) ?: []) : [];
        // a GoatCounter token changed later from the panel (Cont) wins over the one from the setup file
        $t = json_decode((string)@file_get_contents(PRIV . '/panou-tokens.json'), true);
        if (is_array($t) && ($t['made'] ?? null) === ($c['made'] ?? false)) {
            if (is_string($t['goatcounter'] ?? null) && $t['goatcounter'] !== '') $c['goatcounter']['token'] = $t['goatcounter'];
        }
    }
    return $c;
}


/* passkey site: the real one; panou.json may name localhost only, for tests on this computer */
function rp(): array
{
    $w = cfg()['webauthn'] ?? null;
    if (is_array($w) && ($w['rp_id'] ?? '') === 'localhost' && is_array($w['origins'] ?? null)
        && $w['origins'] && !array_filter($w['origins'], fn($o) => !is_string($o) || !preg_match('#^https://localhost(:\d{2,5})?$#D', $o))) {
        return ['localhost', array_values($w['origins'])];
    }
    return [RP_ID, RP_ORIGINS];
}

/* a short notice to the address in the site's profile (the site's own content.json on this server) */
function notify_mail(string $subject, string $body, string $replyTo = ''): bool
{
    $c = json_decode((string)@file_get_contents(PUB . '/content.json'), true);
    $p = is_array($c['profile'] ?? null) ? $c['profile'] : [];
    $to = '';
    foreach ([(string)($p['formEmail'] ?? ''), (string)($p['email'] ?? '')] as $e) {
        $e = trim($e);
        if ($e !== '' && filter_var($e, FILTER_VALIDATE_EMAIL) && !preg_match('/[\r\n,;]/', $e)) { $to = $e; break; }
    }
    if ($to === '' || !function_exists('mail')) return false;
    $headers = "From: husanudaniel.ro <" . MAIL_FROM . ">\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n"
        . "Content-Transfer-Encoding: " . ($replyTo === '' ? '8bit' : 'base64') . "\r\nX-Mailer: husanudaniel-panou";
    if ($replyTo !== '') {   // a visitor's text: base64, so long lines and odd characters stay inside the body
        if (!filter_var($replyTo, FILTER_VALIDATE_EMAIL) || preg_match('/[\s,;<>]/', $replyTo)) return false;
        $headers .= "\r\nReply-To: $replyTo";
        $body = rtrim(chunk_split(base64_encode($body)));
    }
    return @mail($to, mb_encode_mimeheader($subject, 'UTF-8', 'B', "\r\n", 9), $body, $headers, '-f' . MAIL_FROM);
}

function configured(): bool
{
    $c = cfg();
    return is_string($c['user'] ?? null) && $c['user'] !== '' && is_array($c['pass'] ?? null);
}

function is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off')
        || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https'
        || (string)($_SERVER['SERVER_PORT'] ?? '') === '443';
}

function client_ip(): string
{
    return preg_replace('/[^0-9a-fA-F.:]/', '', (string)($_SERVER['REMOTE_ADDR'] ?? '')) ?: '-';
}

function client_ua(): string
{
    return mb_substr(preg_replace('/[\x00-\x1f\x7f]/', '', (string)($_SERVER['HTTP_USER_AGENT'] ?? '')), 0, 160);
}

function now(): int { return time(); }

function security_headers(): void
{
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('X-Frame-Options: DENY');
    header('X-Robots-Tag: noindex, nofollow');
    header('Cache-Control: no-store');
    header('Cross-Origin-Opener-Policy: same-origin');
    header('Permissions-Policy: publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), microphone=(), geolocation=()');
    header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
        . "media-src 'self' blob:; font-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; form-action 'self'; "
        . "base-uri 'none'; object-src 'none'");
}

function out(array $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function plog(string $what, string $more = '', bool $ip = true): void
{
    $f = PRIV . '/panou.log';
    if (@filesize($f) > 512 * 1024) @rename($f, "$f.1");
    @file_put_contents($f, gmdate('Y-m-d\TH:i:s\Z') . ' ' . ($ip ? client_ip() : '-') . " $what" . ($more !== '' ? " $more" : '') . "\n", FILE_APPEND | LOCK_EX);
}

function db(): PDO
{
    static $d = null;
    if ($d) return $d;
    $f = PRIV . '/panou.sqlite';
    $d = new PDO('sqlite:' . $f, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
    $d->exec('PRAGMA busy_timeout = 5000');
    $d->exec('PRAGMA journal_mode = WAL');
    $d->exec(<<<SQL
CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY, pass TEXT NOT NULL, totp TEXT, totp_on INTEGER NOT NULL DEFAULT 0,
  totp_last INTEGER NOT NULL DEFAULT 0, recovery TEXT NOT NULL DEFAULT '[]', made TEXT, updated INTEGER, handle TEXT);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user TEXT NOT NULL, csrf TEXT NOT NULL, stage TEXT NOT NULL,
  created INTEGER NOT NULL, seen INTEGER NOT NULL, ip TEXT, ua TEXT, device INTEGER, idle INTEGER NOT NULL, reauth INTEGER NOT NULL DEFAULT 0,
  remember INTEGER NOT NULL DEFAULT 0, how TEXT);
CREATE TABLE IF NOT EXISTS devices (id INTEGER PRIMARY KEY, token TEXT UNIQUE NOT NULL, user TEXT NOT NULL, name TEXT,
  created INTEGER NOT NULL, used INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, prev TEXT, rotated INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS known (token TEXT PRIMARY KEY, user TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS passkeys (id INTEGER PRIMARY KEY, user TEXT NOT NULL, cred TEXT UNIQUE NOT NULL, pem TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER, transports TEXT);
CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, purpose TEXT NOT NULL, challenge TEXT NOT NULL, user TEXT, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY, ip TEXT, user TEXT, at INTEGER NOT NULL, ok INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS logins (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, ip TEXT, ua TEXT, user TEXT, result TEXT);
CREATE TABLE IF NOT EXISTS versions (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, user TEXT, version TEXT NOT NULL,
  note TEXT, ro BLOB NOT NULL, en BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
  body TEXT NOT NULL, lang TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', mailed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS form_hits (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, ip TEXT NOT NULL, who TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS invites (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT UNIQUE NOT NULL, name TEXT NOT NULL, lang TEXT NOT NULL,
  created INTEGER NOT NULL, expires INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open');
CREATE TABLE IF NOT EXISTS recommendations (id INTEGER PRIMARY KEY AUTOINCREMENT, invite INTEGER UNIQUE NOT NULL, at INTEGER NOT NULL,
  quote TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, company TEXT NOT NULL, lang TEXT NOT NULL, consent TEXT NOT NULL,
  consent_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'waiting', site_quote TEXT);
CREATE TABLE IF NOT EXISTS push_devices (id INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT NOT NULL, endpoint TEXT UNIQUE NOT NULL, p256dh TEXT NOT NULL,
  auth TEXT NOT NULL, name TEXT NOT NULL, browser TEXT NOT NULL, device INTEGER, created INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
SQL);
    @chmod($f, 0600);
    return $d;
}

function q(string $sql, array $args = []): PDOStatement
{
    $s = db()->prepare($sql);
    $s->execute($args);
    return $s;
}

function kv_get(string $k, ?string $def = null): ?string
{
    $v = q('SELECT v FROM kv WHERE k = ?', [$k])->fetchColumn();
    return $v === false ? $def : (string)$v;
}

function kv_set(string $k, string $v): void
{
    q('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', [$k, $v]);
}

function token(int $bytes = 32): string { return bin2hex(random_bytes($bytes)); }

function body_json(int $max = 4 * 1024 * 1024): array
{
    $len = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($len > $max) throw new ApiError('too-large', 413);
    $raw = (string)file_get_contents('php://input', false, null, 0, $max + 1);
    if ($raw === '') return [];
    $j = json_decode($raw, true);
    if (!is_array($j)) throw new ApiError('bad-request');
    return $j;
}

/* Requests that change something must come from the panel itself: same origin (when the browser says) + CSRF token. */
function same_origin(): void
{
    $o = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
    $host = (string)($_SERVER['HTTP_HOST'] ?? '');
    if ($o !== '' && $o !== 'https://' . $host) throw new ApiError('origin', 403);
    $site = strtolower((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? ''));
    if ($site !== '' && $site !== 'same-origin' && $site !== 'none') throw new ApiError('origin', 403);
}

function str_field(array $a, string $k, int $max = 500): string
{
    $v = $a[$k] ?? '';
    if (!is_string($v)) throw new ApiError('bad-request');
    if (mb_strlen($v) > $max) throw new ApiError('too-long');
    return $v;
}
