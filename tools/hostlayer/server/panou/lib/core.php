<?php
/* Panou (admin on the server): shared pieces. Everything secret lives in husanudaniel/private/, never here. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

const REPO = 'daniad24/LandingPageHD';   // the only repository the token is ever used for
const BRANCH = 'main';
const IDLE = 1800;                       // seconds without activity before the session ends
const IDLE_REMEMBERED = 7 * 86400;       // on a device the user chose to remember
const SESSION_MAX = 30 * 86400;
const DEVICE_DAYS = 30;
const COOKIE = '__Secure-panou';
const DEVICE_COOKIE = '__Secure-panou-device';
const PATH = '/panou/';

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
    }
    return $c;
}

function configured(): bool
{
    $c = cfg();
    return is_string($c['user'] ?? null) && $c['user'] !== '' && is_array($c['pass'] ?? null)
        && is_string($c['github']['token'] ?? null) && $c['github']['token'] !== '';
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

function plog(string $what, string $more = ''): void
{
    $f = PRIV . '/panou.log';
    if (@filesize($f) > 512 * 1024) @rename($f, "$f.1");
    @file_put_contents($f, gmdate('Y-m-d\TH:i:s\Z') . ' ' . client_ip() . " $what" . ($more !== '' ? " $more" : '') . "\n", FILE_APPEND | LOCK_EX);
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
  totp_last INTEGER NOT NULL DEFAULT 0, recovery TEXT NOT NULL DEFAULT '[]', made TEXT, updated INTEGER);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user TEXT NOT NULL, csrf TEXT NOT NULL, stage TEXT NOT NULL,
  created INTEGER NOT NULL, seen INTEGER NOT NULL, ip TEXT, ua TEXT, device INTEGER, idle INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS devices (id INTEGER PRIMARY KEY, token TEXT UNIQUE NOT NULL, user TEXT NOT NULL, name TEXT,
  created INTEGER NOT NULL, used INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY, ip TEXT, user TEXT, at INTEGER NOT NULL, ok INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS logins (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, ip TEXT, ua TEXT, user TEXT, result TEXT);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, name TEXT, email TEXT, body TEXT, lang TEXT,
  ip TEXT, status TEXT NOT NULL DEFAULT 'new', mailed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS form_hits (ip TEXT, at INTEGER NOT NULL);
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
