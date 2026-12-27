<?php
/* Panou: the account, password + authenticator code, sessions, "Ține-mă minte", confirming again before sensitive actions. */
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

/* ends every session and forgets every remembered device (passkeys stay: they are not a way in without the device) */
function revoke_all(string $user, ?string $keepSession = null): void
{
    q('DELETE FROM sessions WHERE user = ? AND id != ?', [$user, $keepSession ?? '']);
    q('UPDATE devices SET revoked = 1 WHERE user = ?', [$user]);
    // notifications too, except on the browser that stays signed in (password change)
    q('DELETE FROM push_devices WHERE user = ? AND (browser = ? OR browser != ?)', [$user, '', $keepSession === null ? '' : push_browser()]);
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
        q('DELETE FROM push_devices');
        q('UPDATE devices SET revoked = 1');
        q('DELETE FROM passkeys WHERE user != ?', [$c['user']]);
        q('INSERT INTO users (name, pass, made, updated, handle) VALUES (?, ?, ?, ?, ?)', [$c['user'], encode_setup_pass($c['pass']), $made, now(), token(32)]);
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

/* ---------------------------------------------------------------- growing delay
   Password sign-in counts per address and per account. Anyone can fill those with wrong passwords, and behind the
   hosting's CDN every visitor may even have the same address, so the other ways in never look at them:
   a passkey counts only its own failed signatures, confirming again counts only inside its own session. */

function password_keys(string $user): array
{
    $keys = [['ip', client_ip()]];
    if ($user !== '') $keys[] = ['user', mb_strtolower($user)];
    return $keys;
}

/* its own counter; "scope:" cannot be an address (client_ip keeps only hex digits, dots and colons) nor come from a form */
function scope_key(string $kind, string $id): array
{
    return [['ip', "scope:$kind:$id"]];
}

function wait_seconds(array $keys): int
{
    $since = now() - 3600;
    $wait = 0;
    foreach ($keys as [$col, $val]) {
        $r = q("SELECT COUNT(*) AS n, MAX(at) AS last FROM attempts WHERE $col = ? AND ok = 0 AND at > ?
                AND id > COALESCE((SELECT MAX(id) FROM attempts WHERE $col = ? AND ok = 1), 0)", [$val, $since, $val])->fetch();
        $n = (int)$r['n'];
        if ($n >= 3) $wait = max($wait, (int)$r['last'] + min(2 ** min($n - 2, 10), 900) - now());
    }
    return max(0, $wait);
}

function require_no_wait(array $keys): void
{
    $wait = wait_seconds($keys);
    if ($wait > 0) throw new ApiError('wait', 429, ['retry' => $wait]);
}

function record_attempt(array $keys, bool $ok): void
{
    $v = ['ip' => '', 'user' => ''];
    foreach ($keys as [$col, $val]) $v[$col] = $val;
    q('INSERT INTO attempts (ip, user, at, ok) VALUES (?, ?, ?, ?)', [$v['ip'], $v['user'], now(), $ok ? 1 : 0]);
    if (random_int(1, 50) === 1) q('DELETE FROM attempts WHERE at < ?', [now() - 7 * 86400]);
}

function login_log(string $user, string $result): void
{
    q('INSERT INTO logins (at, ip, ua, user, result) VALUES (?, ?, ?, ?, ?)', [now(), client_ip(), client_ua(), mb_substr($user, 0, 80), $result]);
    q('DELETE FROM logins WHERE id NOT IN (SELECT id FROM logins ORDER BY id DESC LIMIT 300)');
    plog("login-$result");
}

/* ---------------------------------------------------------------- cookies, sessions, remembered devices */

function set_cookie(string $name, string $value, int $expires): void
{
    setcookie($name, $value, ['expires' => $expires, 'path' => PATH, 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
}

function cookie_token(string $name): ?string
{
    $t = $_COOKIE[$name] ?? '';
    return is_string($t) && preg_match('/^[0-9a-f]{64}$/D', $t) ? $t : null;
}

/* $how: passkey | password; a fresh login also counts as "confirmed just now" for sensitive actions */
function new_session(string $user, string $stage, ?int $device, string $how, bool $remember = false): array
{
    $tok = token();
    $csrf = token(16);
    $idle = $device ? SESSION_MAX : IDLE;
    q('INSERT INTO sessions (id, user, csrf, stage, created, seen, ip, ua, device, idle, reauth, remember, how) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [hash('sha256', $tok), $user, $csrf, $stage, now(), now(), client_ip(), client_ua(), $device, $idle, $stage === 'ok' ? now() : 0, $remember ? 1 : 0, $how]);
    set_cookie(COOKIE, $tok, 0);   // no expiry: the browser forgets it when it closes; a remembered device brings it back
    return ['csrf' => $csrf, 'idle' => $idle];
}

function session_row(): ?array
{
    $tok = cookie_token(COOKIE);
    if (!$tok) return null;
    $id = hash('sha256', $tok);
    $r = q('SELECT * FROM sessions WHERE id = ?', [$id])->fetch();
    if (!$r) return null;
    $limit = $r['stage'] === 'ok' ? (int)$r['idle'] : 300;
    $dead = now() - (int)$r['seen'] > $limit || now() - (int)$r['created'] > SESSION_MAX;
    if (!$dead && $r['device']) $dead = !q('SELECT 1 FROM devices WHERE id = ? AND revoked = 0 AND created > ?', [$r['device'], now() - DEVICE_DAYS * 86400])->fetchColumn();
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

/* sensitive actions: a passkey or the password (and code) from the last REAUTH seconds, in this session */
function require_recent(array $s): void
{
    if (now() - (int)$s['reauth'] > REAUTH) throw new ApiError('reauth', 403);
}

function remember_device(string $user): int
{
    $tok = token();
    q('INSERT INTO devices (token, user, name, created, used) VALUES (?, ?, ?, ?, ?)', [hash('sha256', $tok), $user, device_name(client_ua()), now(), now()]);
    set_cookie(DEVICE_COOKIE, $tok, now() + DEVICE_DAYS * 86400);
    return (int)db()->lastInsertId();
}

/* "Ține-mă minte": no session (the browser was closed) but a remembered device → a new session and a NEW device token.
   An old token that comes back after it was replaced means a copy of the cookie: the device is revoked. */
function restore_from_device(): ?array
{
    $tok = cookie_token(DEVICE_COOKIE);
    if (!$tok) return null;
    $h = hash('sha256', $tok);
    $d = q('SELECT * FROM devices WHERE token = ?', [$h])->fetch();
    if (!$d) {
        $old = q('SELECT * FROM devices WHERE prev = ? AND revoked = 0', [$h])->fetch();
        if ($old) {
            if (now() - (int)$old['rotated'] <= 20) return null;   // two tabs opened at once: the other one already has the new token
            q('UPDATE devices SET revoked = 1 WHERE id = ?', [$old['id']]);
            q('DELETE FROM sessions WHERE device = ?', [$old['id']]);
            login_log((string)$old['user'], 'device-token-reused');
        }
        set_cookie(DEVICE_COOKIE, '', 1);
        return null;
    }
    if ((int)$d['revoked'] === 1 || (int)$d['created'] < now() - DEVICE_DAYS * 86400 || !q('SELECT 1 FROM users WHERE name = ?', [$d['user']])->fetchColumn()) {
        set_cookie(DEVICE_COOKIE, '', 1);
        return null;
    }
    $new = token();
    q('UPDATE devices SET token = ?, prev = ?, rotated = ?, used = ? WHERE id = ?', [hash('sha256', $new), $h, now(), now(), $d['id']]);
    set_cookie(DEVICE_COOKIE, $new, (int)$d['created'] + DEVICE_DAYS * 86400);
    $n = new_session((string)$d['user'], 'ok', (int)$d['id'], 'device', true);
    q('UPDATE sessions SET reauth = 0 WHERE csrf = ?', [$n['csrf']]);   // coming back with the device is not a fresh confirmation
    login_log((string)$d['user'], 'device');
    return me(['user' => $d['user'], 'csrf' => $n['csrf'], 'idle' => $n['idle'], 'device' => (int)$d['id'], 'remember' => 1]);
}

function device_name(string $ua): string
{
    $os = preg_match('/iPhone|iPad/', $ua) ? 'iPhone/iPad' : (preg_match('/Android/', $ua) ? 'Android' : (preg_match('/Mac OS X/', $ua) ? 'Mac'
        : (preg_match('/Windows/', $ua) ? 'Windows' : (preg_match('/Linux/', $ua) ? 'Linux' : 'alt dispozitiv'))));
    $br = preg_match('/Edg\//', $ua) ? 'Edge' : (preg_match('/Firefox\//', $ua) ? 'Firefox' : (preg_match('/Chrome\//', $ua) ? 'Chrome'
        : (preg_match('/Safari\//', $ua) ? 'Safari' : 'browser')));
    return "$br pe $os";
}

/* this browser's remembered device, if any, is forgotten */
function forget_this_device(): void
{
    $t = cookie_token(DEVICE_COOKIE);
    if ($t) {
        $id = q('SELECT id FROM devices WHERE token = ?', [hash('sha256', $t)])->fetchColumn();
        if ($id) { q('UPDATE devices SET revoked = 1 WHERE id = ?', [$id]); q('DELETE FROM sessions WHERE device = ?', [$id]); }
        set_cookie(DEVICE_COOKIE, '', 1);
    }
}

function end_session(): void
{
    $tok = cookie_token(COOKIE);
    if ($tok) q('DELETE FROM sessions WHERE id = ?', [hash('sha256', $tok)]);
    set_cookie(COOKIE, '', 1);
}

/* a browser that signed in before; a password login from any other one sends an e-mail notice */
function known_browser(string $user): bool
{
    $t = cookie_token(KNOWN_COOKIE);
    return $t !== null && (bool)q('SELECT 1 FROM known WHERE token = ? AND user = ?', [hash('sha256', $t), $user])->fetchColumn();
}

function mark_known(string $user): void
{
    if (known_browser($user)) return;
    $t = token();
    q('INSERT INTO known (token, user, created) VALUES (?, ?, ?)', [hash('sha256', $t), $user, now()]);
    set_cookie(KNOWN_COOKIE, $t, now() + 400 * 86400);
}

function new_device_notice(string $user): void
{
    $when = (new DateTime('now', new DateTimeZone('Europe/Bucharest')))->format('d.m.Y H:i');
    $sent = notify_mail('Autentificare nouă în panoul husanudaniel.ro',
        "Cineva a intrat în panou cu parola, de pe un dispozitiv nou.\n\nCând: $when\nDe pe: " . device_name(client_ua()) . "\nIP: " . client_ip()
        . "\n\nDacă ai fost tu, nu e nimic de făcut.\nDacă nu, intră în panou (Cont), schimbă parola și apasă „Ieși de peste tot”.\n");
    plog('new-device-notice', $sent ? 'mailed' : 'not-mailed');
}

/* the successful end of any login */
function signed_in(string $user, string $how, bool $remember): array
{
    end_session();
    forget_this_device();
    $device = $remember ? remember_device($user) : null;
    $n = new_session($user, 'ok', $device, $how, $remember);
    if ($how === 'password' && !known_browser($user)) new_device_notice($user);
    mark_known($user);
    login_log($user, $how === 'passkey' ? 'passkey' : 'ok');
    return me(['user' => $user, 'csrf' => $n['csrf'], 'idle' => $n['idle'], 'device' => $device, 'remember' => $remember ? 1 : 0]);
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
        'remember' => !empty($s['remember']) || !empty($s['device']),
        'totp' => (bool)$u['totp_on'], 'recovery_left' => count(json_decode((string)$u['recovery'], true) ?: []),
        'passkeys' => (int)q('SELECT COUNT(*) FROM passkeys WHERE user = ?', [$s['user']])->fetchColumn(), 'site' => site_state(), 'unread' => unread_count()];
}

/* every page load: the open session, or one brought back by a remembered device, or "not signed in" */
function api_me(): array
{
    same_origin();
    $s = session_row();
    if ($s && $s['stage'] === 'ok') { q('UPDATE sessions SET seen = ? WHERE id = ?', [now(), $s['id']]); return me($s); }
    return restore_from_device() ?? ['ok' => false, 'code' => 'login'];
}

function api_login(array $in): array
{
    same_origin();
    $user = str_field($in, 'user', 80);
    $pass = str_field($in, 'pass', 300);
    $keys = password_keys($user);
    // the name in any case (a phone or habit types „daniel” for „Daniel”); compared in constant time, against every account
    $row = false;
    foreach (q('SELECT * FROM users')->fetchAll() as $u) {
        if (hash_equals(mb_strtolower((string)$u['name']), mb_strtolower($user))) $row = $u;
    }
    if ($row) $user = (string)$row['name'];
    $wait = wait_seconds($keys);
    if ($wait > 0) { login_log($user, 'wait'); throw new ApiError('wait', 429, ['retry' => $wait]); }
    static $dummy = null;
    $dummy ??= password_hash('not-the-password', PASSWORD_DEFAULT);
    $ok = verify_pass($row ? (string)$row['pass'] : $dummy, $pass) && $row;
    record_attempt($keys, $ok);
    if (!$ok) {
        usleep(random_int(150, 400) * 1000);
        login_log($user, 'fail');
        throw new ApiError('bad-login', 401);
    }
    if (str_starts_with((string)$row['pass'], 'pbkdf2-sha256$') || password_needs_rehash((string)$row['pass'], defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT)) {
        q('UPDATE users SET pass = ? WHERE name = ?', [new_hash($pass), $row['name']]);
    }
    if ($row['totp_on']) {
        end_session();
        new_session($row['name'], !empty($in['remember']) ? 'code+remember' : 'code', null, 'password');
        login_log($row['name'], 'password-ok');
        return ['ok' => true, 'need' => 'code'];
    }
    return signed_in($row['name'], 'password', !empty($in['remember']));
}

function api_login_code(array $in): array
{
    same_origin();
    $s = session_row();
    if (!$s || !str_starts_with($s['stage'], 'code')) throw new ApiError('login', 401);
    $keys = password_keys($s['user']);
    require_no_wait($keys);
    $u = q('SELECT * FROM users WHERE name = ?', [$s['user']])->fetch();
    $ok = second_factor_ok($u, str_field($in, 'code', 40));
    record_attempt($keys, $ok);
    if (!$ok) { login_log($s['user'], 'bad-code'); throw new ApiError('bad-code', 401); }
    return signed_in($s['user'], 'password', $s['stage'] === 'code+remember');
}

/* confirm again with the password (+ code, when it is on) */
function api_reauth_password(array $s, array $in): array
{
    $keys = scope_key('session', $s['id']);
    require_no_wait($keys);
    $u = q('SELECT * FROM users WHERE name = ?', [$s['user']])->fetch();
    $ok = verify_pass((string)$u['pass'], str_field($in, 'pass', 300));
    if ($ok && $u['totp_on']) $ok = second_factor_ok($u, str_field($in, 'code', 40));
    record_attempt($keys, $ok);
    if (!$ok) { login_log($s['user'], 'reauth-fail'); throw new ApiError($u['totp_on'] ? 'bad-login-code' : 'bad-password', 403); }
    q('UPDATE sessions SET reauth = ? WHERE id = ?', [now(), $s['id']]);
    return ['ok' => true];
}

function api_account(array $s): array
{
    $logins = q('SELECT at, ip, ua, result FROM logins WHERE user = ? ORDER BY id DESC LIMIT 20', [$s['user']])->fetchAll();
    foreach ($logins as &$l) { $l['device'] = device_name((string)$l['ua']); unset($l['ua']); }
    unset($l);
    $devices = q('SELECT id, name, created, used FROM devices WHERE user = ? AND revoked = 0 AND created > ? ORDER BY used DESC',
        [$s['user'], now() - DEVICE_DAYS * 86400])->fetchAll();
    foreach ($devices as &$d) { $d['current'] = (int)$d['id'] === (int)$s['device']; $d['until'] = (int)$d['created'] + DEVICE_DAYS * 86400; }
    unset($d);
    $keys = q('SELECT id, name, created, used FROM passkeys WHERE user = ? ORDER BY created', [$s['user']])->fetchAll();
    $sessions = (int)q('SELECT COUNT(*) FROM sessions WHERE user = ? AND stage = ?', [$s['user'], 'ok'])->fetchColumn();
    return me($s) + ['logins' => $logins, 'devices' => $devices, 'passkey_list' => $keys, 'sessions' => $sessions,
        'recent' => now() - (int)$s['reauth'] <= REAUTH];
}

function api_password(array $s, array $in): array
{
    require_recent($s);
    $new = str_field($in, 'new', 300);
    if (mb_strlen($new) < 14) throw new ApiError('weak-password');
    q('UPDATE users SET pass = ?, updated = ? WHERE name = ?', [new_hash($new), now(), $s['user']]);
    revoke_all($s['user'], $s['id']);
    q('UPDATE sessions SET device = NULL, idle = ?, remember = 0 WHERE id = ?', [IDLE, $s['id']]);
    set_cookie(DEVICE_COOKIE, '', 1);
    plog('password-changed');
    return ['ok' => true];
}

function api_totp_begin(array $s): array
{
    require_recent($s);
    $secret = b32enc(random_bytes(20));
    kv_set('totp-pending:' . $s['user'], json_encode(['s' => $secret, 'at' => now()]));
    $label = rawurlencode('husanudaniel.ro:' . $s['user']);
    return ['ok' => true, 'secret' => $secret, 'uri' => "otpauth://totp/$label?secret=$secret&issuer=husanudaniel.ro&digits=6&period=30"];
}

function api_totp_enable(array $s, array $in): array
{
    require_recent($s);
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

function api_totp_disable(array $s): array
{
    require_recent($s);
    q("UPDATE users SET totp = NULL, totp_on = 0, recovery = '[]' WHERE name = ?", [$s['user']]);
    plog('2fa-off');
    return ['ok' => true];
}

function api_recovery_new(array $s): array
{
    require_recent($s);
    $codes = new_recovery();
    q('UPDATE users SET recovery = ? WHERE name = ?', [json_encode(array_map(fn($c) => hash('sha256', str_replace('-', '', $c)), $codes)), $s['user']]);
    plog('recovery-codes-new');
    return ['ok' => true, 'recovery' => $codes];
}

function api_device_revoke(array $s, array $in): array
{
    $id = (int)($in['id'] ?? 0);
    q('UPDATE devices SET revoked = 1 WHERE id = ? AND user = ?', [$id, $s['user']]);
    q('DELETE FROM push_devices WHERE device = ? AND user = ?', [$id, $s['user']]);
    q('DELETE FROM sessions WHERE device = ? AND user = ? AND id != ?', [$id, $s['user'], $s['id']]);
    if ($id === (int)$s['device']) {
        q('UPDATE sessions SET device = NULL, idle = ?, remember = 0 WHERE id = ?', [IDLE, $s['id']]);
        set_cookie(DEVICE_COOKIE, '', 1);
    }
    return ['ok' => true];
}

/* "Ieși de peste tot": every session (this one too) and every remembered device */
function api_logout_all(array $s): array
{
    revoke_all($s['user']);
    q('DELETE FROM sessions WHERE user = ?', [$s['user']]);
    set_cookie(COOKIE, '', 1);
    set_cookie(DEVICE_COOKIE, '', 1);
    plog('logout-everywhere');
    return ['ok' => true];
}

/* the optional GoatCounter token (visit statistics): replaced from Cont, never shown back; kept in private/panou-tokens.json */
function api_token_set(array $s, array $in): array
{
    require_recent($s);
    $tok = trim(str_field($in, 'token', 300));
    if (($in['kind'] ?? '') !== 'goatcounter') throw new ApiError('bad-request');
    if (!preg_match('/^[A-Za-z0-9_-]{10,200}$/D', $tok)) throw new ApiError('bad-token');
    $f = PRIV . '/panou-tokens.json';
    $tmp = "$f.tmp";
    if (@file_put_contents($tmp, json_encode(['made' => cfg()['made'] ?? null, 'goatcounter' => $tok]), LOCK_EX) === false
        || !@chmod($tmp, 0600) || !@rename($tmp, $f)) throw new ApiError('server-error', 500);
    plog('token-changed', 'goatcounter');
    return ['ok' => true];
}
