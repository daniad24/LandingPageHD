<?php
/* Panou: accounts, login, sessions, remembered devices, authenticator codes. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

/* ---------------------------------------------------------------- passwords */

function encode_setup_pass(array $p): string
{
    // made by tools/hostlayer/panou-setup.py (Python has no bcrypt): pbkdf2-sha256; replaced by password_hash() at first login
    if (($p['algo'] ?? '') !== 'pbkdf2-sha256' || !is_int($p['iter'] ?? null) || $p['iter'] < 200000
        || !is_string($p['salt'] ?? null) || !is_string($p['hash'] ?? null)) throw new RuntimeException('bad setup password');
    return "pbkdf2-sha256\${$p['iter']}\${$p['salt']}\${$p['hash']}";
}

function verify_pass(string $stored, string $pw): bool
{
    if (str_starts_with($stored, 'pbkdf2-sha256$')) {
        $parts = explode('$', $stored);
        if (count($parts) !== 4) return false;
        $salt = base64_decode($parts[2], true);
        $want = base64_decode($parts[3], true);
        if ($salt === false || $want === false) return false;
        return hash_equals($want, hash_pbkdf2('sha256', $pw, $salt, (int)$parts[1], strlen($want), true));
    }
    return password_verify($pw, $stored);
}

function new_hash(string $pw): string
{
    return password_hash($pw, defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT);
}

function revoke_all(string $user, ?string $keepSession = null): void
{
    q('DELETE FROM sessions WHERE user = ? AND id != ?', [$user, $keepSession ?? '']);
    q('UPDATE devices SET revoked = 1 WHERE user = ?', [$user]);
}

/* The account comes from private/panou.json (written by panou-setup.py). Running the setup again (new "made") sets the
   new password; private/panou-parola.json (setup --password-only) resets only the password. Both end all sessions. */
function sync_users(): void
{
    if (!configured()) return;
    $c = cfg();
    $made = (string)($c['made'] ?? '');
    $row = q('SELECT name, made FROM users WHERE name = ?', [$c['user']])->fetch();
    if (!$row) {
        q('DELETE FROM users WHERE name != ?', [$c['user']]);
        q('DELETE FROM sessions');
        q('UPDATE devices SET revoked = 1');
        q('INSERT INTO users (name, pass, made, updated) VALUES (?, ?, ?, ?)', [$c['user'], encode_setup_pass($c['pass']), $made, now()]);
        plog('account-created');
    } elseif ($row['made'] !== $made) {
        q('UPDATE users SET pass = ?, made = ?, updated = ? WHERE name = ?', [encode_setup_pass($c['pass']), $made, now(), $c['user']]);
        revoke_all($c['user']);
        plog('password-set-from-setup');
    }
    $rf = PRIV . '/panou-parola.json';
    if (is_file($rf)) {
        $r = json_decode((string)file_get_contents($rf), true);
        $key = 'reset:' . hash('sha256', (string)file_get_contents($rf));
        if (is_array($r) && ($r['user'] ?? '') === $c['user'] && is_array($r['pass'] ?? null) && kv_get($key) === null) {
            q('UPDATE users SET pass = ?, updated = ? WHERE name = ?', [encode_setup_pass($r['pass']), now(), $c['user']]);
            if (!empty($r['disable_2fa'])) q("UPDATE users SET totp = NULL, totp_on = 0, recovery = '[]' WHERE name = ?", [$c['user']]);
            revoke_all($c['user']);
            kv_set($key, (string)now());
            plog('password-reset', !empty($r['disable_2fa']) ? '2fa-off' : '');
        }
        @unlink($rf);
    }
}

/* ---------------------------------------------------------------- growing delay per IP and per account */

function wait_seconds(string $user, bool $deviceOk): int
{
    $since = now() - 3600;
    $wait = 0;
    $keys = [['ip', client_ip()]];
    if (!$deviceOk) $keys[] = ['user', mb_strtolower($user)];   // a remembered device is not slowed down by others' failures on the account
    foreach ($keys as [$col, $val]) {
        $r = q("SELECT COUNT(*) AS n, MAX(at) AS last FROM attempts WHERE $col = ? AND ok = 0 AND at > ?
                AND at > COALESCE((SELECT MAX(at) FROM attempts WHERE $col = ? AND ok = 1), 0)", [$val, $since, $val])->fetch();
        $n = (int)$r['n'];
        if ($n >= 3) $wait = max($wait, (int)$r['last'] + min(2 ** ($n - 2), 900) - now());
    }
    return max(0, $wait);
}

function record_attempt(string $user, bool $ok): void
{
    q('INSERT INTO attempts (ip, user, at, ok) VALUES (?, ?, ?, ?)', [client_ip(), mb_strtolower($user), now(), $ok ? 1 : 0]);
    if (random_int(1, 50) === 1) q('DELETE FROM attempts WHERE at < ?', [now() - 7 * 86400]);
}

function login_log(string $user, string $result): void
{
    q('INSERT INTO logins (at, ip, ua, user, result) VALUES (?, ?, ?, ?, ?)', [now(), client_ip(), client_ua(), mb_substr($user, 0, 80), $result]);
    q('DELETE FROM logins WHERE id NOT IN (SELECT id FROM logins ORDER BY id DESC LIMIT 300)');
    plog("login-$result");
}

/* ---------------------------------------------------------------- sessions and remembered devices */

function set_cookie(string $name, string $value, int $expires): void
{
    setcookie($name, $value, ['expires' => $expires, 'path' => PATH, 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
}

function new_session(string $user, string $stage, ?int $device): array
{
    $tok = token();
    $csrf = token(16);
    q('INSERT INTO sessions (id, user, csrf, stage, created, seen, ip, ua, device, idle) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [hash('sha256', $tok), $user, $csrf, $stage, now(), now(), client_ip(), client_ua(), $device, $device ? IDLE_REMEMBERED : IDLE]);
    set_cookie(COOKIE, $tok, 0);
    return ['csrf' => $csrf, 'idle' => $device ? IDLE_REMEMBERED : IDLE];
}

function session_id_hash(): ?string
{
    $tok = $_COOKIE[COOKIE] ?? '';
    return is_string($tok) && preg_match('/^[0-9a-f]{64}$/D', $tok) ? hash('sha256', $tok) : null;
}

function session_row(): ?array
{
    $id = session_id_hash();
    if (!$id) return null;
    $r = q('SELECT * FROM sessions WHERE id = ?', [$id])->fetch();
    if (!$r) return null;
    $limit = $r['stage'] === 'ok' ? (int)$r['idle'] : 300;
    $dead = now() - (int)$r['seen'] > $limit || now() - (int)$r['created'] > SESSION_MAX;
    if (!$dead && $r['device']) $dead = (int)q('SELECT revoked FROM devices WHERE id = ?', [$r['device']])->fetchColumn() === 1;
    if (!$dead) $dead = !q('SELECT 1 FROM users WHERE name = ?', [$r['user']])->fetchColumn();
    if ($dead) { q('DELETE FROM sessions WHERE id = ?', [$id]); return null; }
    return $r;
}

function require_user(): array
{
    $s = session_row();
    if (!$s || $s['stage'] !== 'ok') throw new ApiError('login', 401);
    q('UPDATE sessions SET seen = ? WHERE id = ?', [now(), $s['id']]);
    return $s;
}

function require_csrf(array $s): void
{
    same_origin();
    $h = $_SERVER['HTTP_X_CSRF'] ?? '';
    if (!is_string($h) || !hash_equals($s['csrf'], $h)) throw new ApiError('csrf', 403);
}

function device_for(string $user): ?int
{
    $tok = $_COOKIE[DEVICE_COOKIE] ?? '';
    if (!is_string($tok) || !preg_match('/^[0-9a-f]{64}$/D', $tok)) return null;
    $r = q('SELECT id FROM devices WHERE token = ? AND user = ? AND revoked = 0 AND created > ?',
        [hash('sha256', $tok), $user, now() - DEVICE_DAYS * 86400])->fetch();
    if (!$r) return null;
    q('UPDATE devices SET used = ? WHERE id = ?', [now(), $r['id']]);
    return (int)$r['id'];
}

function remember_device(string $user): int
{
    $tok = token();
    q('INSERT INTO devices (token, user, name, created, used) VALUES (?, ?, ?, ?, ?)', [hash('sha256', $tok), $user, device_name(client_ua()), now(), now()]);
    set_cookie(DEVICE_COOKIE, $tok, now() + DEVICE_DAYS * 86400);
    return (int)db()->lastInsertId();
}

function device_name(string $ua): string
{
    $os = preg_match('/iPhone|iPad/', $ua) ? 'iPhone/iPad' : (preg_match('/Android/', $ua) ? 'Android' : (preg_match('/Mac OS X/', $ua) ? 'Mac'
        : (preg_match('/Windows/', $ua) ? 'Windows' : (preg_match('/Linux/', $ua) ? 'Linux' : 'Alt dispozitiv'))));
    $br = preg_match('/Edg\//', $ua) ? 'Edge' : (preg_match('/Firefox\//', $ua) ? 'Firefox' : (preg_match('/Chrome\//', $ua) ? 'Chrome'
        : (preg_match('/Safari\//', $ua) ? 'Safari' : 'browser')));
    return "$br pe $os";
}

function end_session(): void
{
    $id = session_id_hash();
    if ($id) q('DELETE FROM sessions WHERE id = ?', [$id]);
    set_cookie(COOKIE, '', 1);
}

/* ---------------------------------------------------------------- authenticator codes (RFC 6238) and recovery codes */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function b32enc(string $bin): string
{
    $bits = '';
    foreach (str_split($bin) as $c) $bits .= str_pad(decbin(ord($c)), 8, '0', STR_PAD_LEFT);
    $out = '';
    foreach (str_split($bits, 5) as $chunk) $out .= B32[bindec(str_pad($chunk, 5, '0'))];
    return $out;
}

function b32dec(string $s): string
{
    $bits = '';
    foreach (str_split(strtoupper(preg_replace('/[^A-Za-z2-7]/', '', $s))) as $c) $bits .= str_pad(decbin(strpos(B32, $c)), 5, '0', STR_PAD_LEFT);
    $out = '';
    foreach (str_split($bits, 8) as $byte) if (strlen($byte) === 8) $out .= chr(bindec($byte));
    return $out;
}

function totp_at(string $secret, int $step): string
{
    $h = hash_hmac('sha1', pack('J', $step), $secret, true);
    $o = ord($h[19]) & 0x0f;
    $v = (unpack('N', substr($h, $o, 4))[1] & 0x7fffffff) % 1000000;
    return str_pad((string)$v, 6, '0', STR_PAD_LEFT);
}

/* A code is accepted once (codes from the step already used, or older, are refused), with 30 s of clock drift either way. */
function totp_ok(string $b32, int $last, string $code, ?int &$used): bool
{
    $sec = b32dec($b32);
    $t = intdiv(now(), 30);
    foreach ([0, -1, 1] as $d) {
        $st = $t + $d;
        if ($st <= $last) continue;
        if (hash_equals(totp_at($sec, $st), $code)) { $used = $st; return true; }
    }
    return false;
}

function new_recovery(): array
{
    $alpha = 'abcdefghjkmnpqrstuvwxyz23456789';
    $codes = [];
    for ($i = 0; $i < 10; $i++) {
        $c = '';
        for ($j = 0; $j < 12; $j++) $c .= $alpha[random_int(0, strlen($alpha) - 1)];
        $codes[] = substr($c, 0, 4) . '-' . substr($c, 4, 4) . '-' . substr($c, 8, 4);
    }
    return $codes;
}

function second_factor_ok(array $u, string $code): bool
{
    $code = strtolower(preg_replace('/\s+/', '', $code));
    if (preg_match('/^\d{6}$/D', $code)) {
        $used = null;
        if ($u['totp_on'] && totp_ok((string)$u['totp'], (int)$u['totp_last'], $code, $used)) {
            q('UPDATE users SET totp_last = ? WHERE name = ?', [$used, $u['name']]);
            return true;
        }
        return false;
    }
    $norm = preg_replace('/[^a-z0-9]/', '', $code);
    if (strlen($norm) !== 12) return false;
    $h = hash('sha256', $norm);
    $list = json_decode((string)$u['recovery'], true) ?: [];
    foreach ($list as $i => $stored) {
        if (hash_equals($stored, $h)) {
            unset($list[$i]);
            q('UPDATE users SET recovery = ? WHERE name = ?', [json_encode(array_values($list)), $u['name']]);
            plog('recovery-code-used', 'left=' . count($list));
            return true;
        }
    }
    return false;
}

/* ---------------------------------------------------------------- endpoints */

function me(array $s, ?array $extra = null): array
{
    $u = q('SELECT totp_on, recovery FROM users WHERE name = ?', [$s['user']])->fetch();
    return ($extra ?? []) + ['ok' => true, 'user' => $s['user'], 'csrf' => $s['csrf'], 'idle' => (int)$s['idle'],
        'totp' => (bool)$u['totp_on'], 'recovery_left' => count(json_decode((string)$u['recovery'], true) ?: []),
        'unread' => (int)q("SELECT COUNT(*) FROM messages WHERE status = 'new'")->fetchColumn()];
}

function api_login(array $in): array
{
    same_origin();
    $user = str_field($in, 'user', 80);
    $pass = str_field($in, 'pass', 300);
    $row = $user === '' ? false : q('SELECT * FROM users WHERE name = ?', [$user])->fetch();
    $device = $row ? device_for($row['name']) : null;
    $wait = wait_seconds($user, $device !== null);
    if ($wait > 0) { login_log($user, 'wait'); throw new ApiError('wait', 429, ['retry' => $wait]); }
    static $dummy = null;
    $dummy ??= password_hash('not-the-password', PASSWORD_DEFAULT);
    $ok = verify_pass($row ? (string)$row['pass'] : $dummy, $pass) && $row && hash_equals((string)$row['name'], $user);
    record_attempt($user, $ok);
    if (!$ok) {
        usleep(random_int(150, 400) * 1000);
        login_log($user, 'fail');
        throw new ApiError('bad-login', 401);
    }
    if (str_starts_with((string)$row['pass'], 'pbkdf2-sha256$') || password_needs_rehash((string)$row['pass'], defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT)) {
        q('UPDATE users SET pass = ? WHERE name = ?', [new_hash($pass), $row['name']]);
    }
    end_session();
    if ($row['totp_on'] && !$device) {
        new_session($row['name'], !empty($in['remember']) ? 'code+remember' : 'code', null);
        login_log($row['name'], 'password-ok');
        return ['ok' => true, 'need' => 'code'];
    }
    if (!empty($in['remember']) && !$device) $device = remember_device($row['name']);
    $s = new_session($row['name'], 'ok', $device);
    login_log($row['name'], 'ok');
    return me(['user' => $row['name'], 'csrf' => $s['csrf'], 'idle' => $s['idle']]);
}

function api_login_code(array $in): array
{
    same_origin();
    $s = session_row();
    if (!$s || !str_starts_with($s['stage'], 'code')) throw new ApiError('login', 401);
    $wait = wait_seconds($s['user'], false);
    if ($wait > 0) throw new ApiError('wait', 429, ['retry' => $wait]);
    $u = q('SELECT * FROM users WHERE name = ?', [$s['user']])->fetch();
    $ok = second_factor_ok($u, str_field($in, 'code', 40));
    record_attempt($s['user'], $ok);
    if (!$ok) { login_log($s['user'], 'bad-code'); throw new ApiError('bad-code', 401); }
    end_session();
    $device = $s['stage'] === 'code+remember' ? remember_device($s['user']) : null;
    $n = new_session($s['user'], 'ok', $device);
    login_log($s['user'], 'ok');
    return me(['user' => $s['user'], 'csrf' => $n['csrf'], 'idle' => $n['idle']]);
}

function api_account(array $s): array
{
    $logins = q('SELECT at, ip, ua, result FROM logins WHERE user = ? ORDER BY id DESC LIMIT 20', [$s['user']])->fetchAll();
    foreach ($logins as &$l) $l['device'] = device_name((string)$l['ua']);
    unset($l);
    $devices = q('SELECT id, name, created, used FROM devices WHERE user = ? AND revoked = 0 AND created > ? ORDER BY used DESC',
        [$s['user'], now() - DEVICE_DAYS * 86400])->fetchAll();
    foreach ($devices as &$d) $d['current'] = (int)$d['id'] === (int)$s['device'];
    unset($d);
    $sessions = (int)q('SELECT COUNT(*) FROM sessions WHERE user = ? AND stage = ?', [$s['user'], 'ok'])->fetchColumn();
    return me($s) + ['logins' => $logins, 'devices' => $devices, 'sessions' => $sessions];
}

function check_password(array $s, array $in): void
{
    $u = q('SELECT pass FROM users WHERE name = ?', [$s['user']])->fetch();
    $wait = wait_seconds($s['user'], true);
    if ($wait > 0) throw new ApiError('wait', 429, ['retry' => $wait]);
    $ok = verify_pass((string)$u['pass'], str_field($in, 'pass', 300));
    record_attempt($s['user'], $ok);
    if (!$ok) throw new ApiError('bad-password', 403);
}

function api_password(array $s, array $in): array
{
    check_password($s, $in);
    $new = str_field($in, 'new', 300);
    if (mb_strlen($new) < 14) throw new ApiError('weak-password');
    q('UPDATE users SET pass = ?, updated = ? WHERE name = ?', [new_hash($new), now(), $s['user']]);
    revoke_all($s['user'], $s['id']);
    q('UPDATE sessions SET device = NULL, idle = ? WHERE id = ?', [IDLE, $s['id']]);
    plog('password-changed');
    return ['ok' => true];
}

function api_totp_begin(array $s): array
{
    $secret = b32enc(random_bytes(20));
    kv_set('totp-pending:' . $s['user'], json_encode(['s' => $secret, 'at' => now()]));
    $label = rawurlencode('husanudaniel.ro:' . $s['user']);
    return ['ok' => true, 'secret' => $secret, 'uri' => "otpauth://totp/$label?secret=$secret&issuer=husanudaniel.ro&digits=6&period=30"];
}

function api_totp_enable(array $s, array $in): array
{
    $p = json_decode((string)kv_get('totp-pending:' . $s['user'], ''), true);
    if (!is_array($p) || now() - (int)$p['at'] > 900) throw new ApiError('totp-expired');
    $used = null;
    if (!totp_ok($p['s'], 0, preg_replace('/\s+/', '', str_field($in, 'code', 20)), $used)) throw new ApiError('bad-code');
    $codes = new_recovery();
    q('UPDATE users SET totp = ?, totp_on = 1, totp_last = ?, recovery = ? WHERE name = ?',
        [$p['s'], $used, json_encode(array_map(fn($c) => hash('sha256', str_replace('-', '', $c)), $codes)), $s['user']]);
    q('DELETE FROM kv WHERE k = ?', ['totp-pending:' . $s['user']]);
    plog('2fa-on');
    return ['ok' => true, 'recovery' => $codes];
}

function api_totp_disable(array $s, array $in): array
{
    check_password($s, $in);
    q("UPDATE users SET totp = NULL, totp_on = 0, recovery = '[]' WHERE name = ?", [$s['user']]);
    plog('2fa-off');
    return ['ok' => true];
}

function api_recovery_new(array $s, array $in): array
{
    check_password($s, $in);
    $codes = new_recovery();
    q('UPDATE users SET recovery = ? WHERE name = ?', [json_encode(array_map(fn($c) => hash('sha256', str_replace('-', '', $c)), $codes)), $s['user']]);
    plog('recovery-codes-new');
    return ['ok' => true, 'recovery' => $codes];
}

function api_device_revoke(array $s, array $in): array
{
    $id = (int)($in['id'] ?? 0);
    q('UPDATE devices SET revoked = 1 WHERE id = ? AND user = ?', [$id, $s['user']]);
    q('DELETE FROM sessions WHERE device = ? AND user = ? AND id != ?', [$id, $s['user'], $s['id']]);
    if ($id === (int)$s['device']) q('UPDATE sessions SET device = NULL, idle = ? WHERE id = ?', [IDLE, $s['id']]);
    return ['ok' => true];
}

function api_logout_others(array $s): array
{
    q('DELETE FROM sessions WHERE user = ? AND id != ?', [$s['user'], $s['id']]);
    return ['ok' => true];
}
