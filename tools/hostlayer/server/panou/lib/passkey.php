<?php
/* Panou: passkeys (WebAuthn). The checks of signatures and authenticator data are done by lbuchs/WebAuthn (lib/webauthn/,
   MIT, v2.2.0, unchanged); this file does what the library leaves to us: exact origins, single-use short-lived challenges,
   which credential belongs to whom, the signature counter, and names / last use / removal. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

require_once __DIR__ . '/webauthn/WebAuthn.php';

function b64u(string $bin): string { return rtrim(strtr(base64_encode($bin), '+/', '-_'), '='); }
function unb64u(string $s): string
{
    if (!preg_match('/^[A-Za-z0-9_-]*$/D', $s)) throw new ApiError('bad-request');
    $b = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
    if ($b === false) throw new ApiError('bad-request');
    return $b;
}

function wa(): \lbuchs\WebAuthn\WebAuthn
{
    [$rpId] = rp();
    // attestation "none": we do not ask which brand of authenticator it is, so no certificates are fetched or stored
    return new \lbuchs\WebAuthn\WebAuthn('husanudaniel.ro', $rpId, ['none'], true);
}

/* a ceremony = one challenge, bound to this browser by a cookie, usable once, for 2 minutes */
function challenge_new(string $purpose, ?string $user): string
{
    q('DELETE FROM challenges WHERE created < ?', [now() - CHALLENGE_TTL]);
    $old = cookie_token(CHALLENGE_COOKIE);
    if ($old) q('DELETE FROM challenges WHERE id = ?', [hash('sha256', $old)]);
    $tok = token();
    $ch = random_bytes(32);
    q('INSERT INTO challenges (id, purpose, challenge, user, created) VALUES (?, ?, ?, ?, ?)', [hash('sha256', $tok), $purpose, bin2hex($ch), $user, now()]);
    set_cookie(CHALLENGE_COOKIE, $tok, 0);
    return $ch;
}

function challenge_take(string $purpose, ?string $user): string
{
    $tok = cookie_token(CHALLENGE_COOKIE);
    if (!$tok) throw new ApiError('passkey-expired', 400);
    $id = hash('sha256', $tok);
    $r = q('SELECT * FROM challenges WHERE id = ?', [$id])->fetch();
    q('DELETE FROM challenges WHERE id = ?', [$id]);   // used once, whatever happens next
    set_cookie(CHALLENGE_COOKIE, '', 1);
    if (!$r || $r['purpose'] !== $purpose || now() - (int)$r['created'] > CHALLENGE_TTL || ($user !== null && $r['user'] !== $user)) {
        throw new ApiError('passkey-expired', 400);
    }
    return (string)hex2bin($r['challenge']);
}

/* the library only checks that the origin ends with the RP ID; we want one of the exact addresses */
function client_data_ok(string $json, string $type): void
{
    [, $origins] = rp();
    $c = json_decode($json, true);
    if (!is_array($c) || ($c['type'] ?? '') !== $type || !in_array($c['origin'] ?? '', $origins, true) || !empty($c['crossOrigin'])) {
        plog('passkey-refused', 'origin');
        throw new ApiError('passkey-failed', 401);
    }
}

function wa_fail(\Throwable $e, string $user = ''): never
{
    plog('passkey-refused', $e instanceof \lbuchs\WebAuthn\WebAuthnException ? 'code=' . $e->getCode() : get_class($e));
    record_attempt($user, false);
    throw new ApiError('passkey-failed', 401);
}

/* ---------------------------------------------------------------- sign in */

function api_passkey_login_begin(): array
{
    same_origin();
    $wait = wait_seconds('');
    if ($wait > 0) throw new ApiError('wait', 429, ['retry' => $wait]);
    [$rpId] = rp();
    // no list of credentials: the phone or computer offers the passkeys it has for this site (no user name needed)
    return ['ok' => true, 'options' => ['challenge' => b64u(challenge_new('login', null)), 'rpId' => $rpId, 'timeout' => 120000,
        'userVerification' => 'required', 'allowCredentials' => []]];
}

function api_passkey_login(array $in): array
{
    same_origin();
    $wait = wait_seconds('');
    if ($wait > 0) throw new ApiError('wait', 429, ['retry' => $wait]);
    $challenge = challenge_take('login', null);
    $cred = str_field($in, 'id', 2000);
    $cd = unb64u(str_field($in, 'clientDataJSON', 4000));
    $ad = unb64u(str_field($in, 'authenticatorData', 4000));
    $sig = unb64u(str_field($in, 'signature', 4000));
    $handle = unb64u(str_field($in, 'userHandle', 400));
    $k = q('SELECT p.*, u.handle FROM passkeys p JOIN users u ON u.name = p.user WHERE p.cred = ?', [b64u(unb64u($cred))])->fetch();
    if (!$k) { plog('passkey-refused', 'unknown-credential'); record_attempt('', false); login_log('', 'passkey-unknown'); throw new ApiError('passkey-failed', 401); }
    // the passkey says whose it is; it must be the owner of this credential
    if ($handle === '' || !hash_equals((string)$k['handle'], bin2hex($handle))) { plog('passkey-refused', 'user-handle'); record_attempt('', false); throw new ApiError('passkey-failed', 401); }
    client_data_ok($cd, 'webauthn.get');
    $w = wa();
    try {
        $w->processGet($cd, $ad, $sig, (string)$k['pem'], $challenge, (int)$k['counter'], true, true);
    } catch (\lbuchs\WebAuthn\WebAuthnException $e) { login_log((string)$k['user'], 'passkey-fail'); wa_fail($e); }
    q('UPDATE passkeys SET counter = ?, used = ? WHERE id = ?', [(int)($w->getSignatureCounter() ?? $k['counter']), now(), $k['id']]);
    record_attempt('', true);
    return signed_in((string)$k['user'], 'passkey', !empty($in['remember']));
}

/* ---------------------------------------------------------------- confirm again (sensitive actions) */

function api_passkey_reauth_begin(array $s): array
{
    [$rpId] = rp();
    $ids = array_map(fn($r) => ['type' => 'public-key', 'id' => $r['cred']], q('SELECT cred FROM passkeys WHERE user = ?', [$s['user']])->fetchAll());
    if (!$ids) throw new ApiError('no-passkey');
    return ['ok' => true, 'options' => ['challenge' => b64u(challenge_new('reauth', $s['user'])), 'rpId' => $rpId, 'timeout' => 120000,
        'userVerification' => 'required', 'allowCredentials' => $ids]];
}

function api_passkey_reauth(array $s, array $in): array
{
    $wait = wait_seconds($s['user']);
    if ($wait > 0) throw new ApiError('wait', 429, ['retry' => $wait]);
    $challenge = challenge_take('reauth', $s['user']);
    $k = q('SELECT * FROM passkeys WHERE cred = ? AND user = ?', [b64u(unb64u(str_field($in, 'id', 2000))), $s['user']])->fetch();
    if (!$k) { record_attempt($s['user'], false); throw new ApiError('passkey-failed', 401); }
    $cd = unb64u(str_field($in, 'clientDataJSON', 4000));
    client_data_ok($cd, 'webauthn.get');
    $w = wa();
    try {
        $w->processGet($cd, unb64u(str_field($in, 'authenticatorData', 4000)), unb64u(str_field($in, 'signature', 4000)), (string)$k['pem'], $challenge, (int)$k['counter'], true, true);
    } catch (\lbuchs\WebAuthn\WebAuthnException $e) { wa_fail($e, $s['user']); }
    q('UPDATE passkeys SET counter = ?, used = ? WHERE id = ?', [(int)($w->getSignatureCounter() ?? $k['counter']), now(), $k['id']]);
    q('UPDATE sessions SET reauth = ? WHERE id = ?', [now(), $s['id']]);
    record_attempt($s['user'], true);
    return ['ok' => true];
}

/* ---------------------------------------------------------------- add, rename, remove */

function api_passkey_add_begin(array $s): array
{
    require_recent($s);
    [$rpId] = rp();
    $u = q('SELECT handle FROM users WHERE name = ?', [$s['user']])->fetch();
    $exclude = array_map(fn($r) => ['type' => 'public-key', 'id' => $r['cred']], q('SELECT cred FROM passkeys WHERE user = ?', [$s['user']])->fetchAll());
    return ['ok' => true, 'options' => [
        'challenge' => b64u(challenge_new('add', $s['user'])),
        'rp' => ['id' => $rpId, 'name' => 'husanudaniel.ro'],
        'user' => ['id' => b64u((string)hex2bin((string)$u['handle'])), 'name' => $s['user'], 'displayName' => $s['user'] . ' (husanudaniel.ro)'],
        'pubKeyCredParams' => [['type' => 'public-key', 'alg' => -7], ['type' => 'public-key', 'alg' => -8], ['type' => 'public-key', 'alg' => -257]],
        'authenticatorSelection' => ['residentKey' => 'required', 'requireResidentKey' => true, 'userVerification' => 'required'],
        'attestation' => 'none', 'timeout' => 120000, 'excludeCredentials' => $exclude],
        'name' => device_name(client_ua())];
}

function api_passkey_add(array $s, array $in): array
{
    require_recent($s);
    $challenge = challenge_take('add', $s['user']);
    $cd = unb64u(str_field($in, 'clientDataJSON', 4000));
    client_data_ok($cd, 'webauthn.create');
    try {
        $d = wa()->processCreate($cd, unb64u(str_field($in, 'attestationObject', 20000)), $challenge, true, true, false, false);
    } catch (\lbuchs\WebAuthn\WebAuthnException $e) { wa_fail($e, $s['user']); }
    $cred = b64u((string)$d->credentialId);
    if (q('SELECT 1 FROM passkeys WHERE cred = ?', [$cred])->fetchColumn()) throw new ApiError('passkey-exists', 409);
    if ((int)q('SELECT COUNT(*) FROM passkeys WHERE user = ?', [$s['user']])->fetchColumn() >= 20) throw new ApiError('too-many', 400);
    $name = one_line_name(str_field($in, 'name', 200)) ?: device_name(client_ua());
    $tr = array_values(array_filter((array)($in['transports'] ?? []), fn($t) => is_string($t) && preg_match('/^[a-z-]{2,20}$/D', $t)));
    q('INSERT INTO passkeys (user, cred, pem, counter, name, created, transports) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [$s['user'], $cred, (string)$d->credentialPublicKey, (int)($d->signatureCounter ?? 0), $name, now(), json_encode($tr)]);
    plog('passkey-added');
    return ['ok' => true];
}

function one_line_name(string $s): string
{
    return mb_substr(trim((string)preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $s)), 0, 60);
}

function api_passkey_rename(array $s, array $in): array
{
    $name = one_line_name(str_field($in, 'name', 200));
    if ($name === '') throw new ApiError('bad-request');
    $n = q('UPDATE passkeys SET name = ? WHERE id = ? AND user = ?', [$name, (int)($in['id'] ?? 0), $s['user']])->rowCount();
    if (!$n) throw new ApiError('not-found', 404);
    return ['ok' => true];
}

function api_passkey_remove(array $s, array $in): array
{
    require_recent($s);
    $n = q('DELETE FROM passkeys WHERE id = ? AND user = ?', [(int)($in['id'] ?? 0), $s['user']])->rowCount();
    if (!$n) throw new ApiError('not-found', 404);
    plog('passkey-removed');
    return ['ok' => true];
}
