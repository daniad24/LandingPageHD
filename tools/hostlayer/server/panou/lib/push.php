<?php
/* Panou: notifications on Daniel's devices (Web Push). No library: the encryption is RFC 8291 (aes128gcm) and the signature
   RFC 8292 (VAPID, ES256), both on PHP's openssl; tools/hostlayer/test-push.php checks them against the RFC's own example.
   What is sent is only the kind ("message"), never a name or a text. The server's key: private/panou-vapid.json, made here
   the first time. A push leaves only after the visitor has the answer, so it can neither delay nor lose a message. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

const PUSH_DEVICES = 10;
const PUSH_SECONDS = 8;          // for all devices together
const PUSH_TTL = 2 * 86400;      // how long the push service keeps it for a phone that is off
const PUSH_SUBJECT = 'https://husanudaniel.ro';
const P256_DER = '3059301306072a8648ce3d020106082a8648ce3d030107034200';   // what comes before the 65 bytes of a public key

/* ---------------------------------------------------------------- keys, encryption, signature */

function p256_public_pem(string $raw): string
{
    return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin(P256_DER) . $raw), 64, "\n") . "-----END PUBLIC KEY-----\n";
}

function p256_raw(OpenSSLAsymmetricKey $k): string
{
    $ec = openssl_pkey_get_details($k)['ec'];
    return "\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT);
}

function p256_new(): OpenSSLAsymmetricKey
{
    return openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']) ?: throw new RuntimeException('no EC key');
}

/* The body of one push. $key and $salt are new for every push; only the test gives them. */
function push_encrypt(string $plain, string $uaPublic, string $auth, ?OpenSSLAsymmetricKey $key = null, ?string $salt = null): string
{
    $key ??= p256_new();
    $salt ??= random_bytes(16);
    $asPublic = p256_raw($key);
    $secret = openssl_pkey_derive(p256_public_pem($uaPublic), $key);
    if ($secret === false) throw new RuntimeException('bad device key');
    $ikm = hash_hkdf('sha256', str_pad($secret, 32, "\0", STR_PAD_LEFT), 32, "WebPush: info\0" . $uaPublic . $asPublic, $auth);
    $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt);
    $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt);
    $tag = '';
    $c = openssl_encrypt($plain . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag);
    if ($c === false) throw new RuntimeException('encrypt');
    return $salt . pack('N', 4096) . chr(65) . $asPublic . $c . $tag;
}

/* openssl signs in DER; a JWT wants the two numbers side by side, 32 bytes each */
function der_to_raw(string $der): string
{
    $at = 2;
    $out = '';
    for ($i = 0; $i < 2; $i++) {
        $len = ord($der[$at + 1]);
        $out .= str_pad(ltrim(substr($der, $at + 2, $len), "\0"), 32, "\0", STR_PAD_LEFT);
        $at += 2 + $len;
    }
    return $out;
}

function vapid_header(string $endpoint, array $vapid): string
{
    $p = parse_url($endpoint);
    $jwt = b64u('{"typ":"JWT","alg":"ES256"}') . '.' . b64u((string)json_encode(
        ['aud' => 'https://' . $p['host'], 'exp' => now() + 12 * 3600, 'sub' => PUSH_SUBJECT], JSON_UNESCAPED_SLASHES));
    if (!openssl_sign($jwt, $der, $vapid['pem'], OPENSSL_ALGO_SHA256)) throw new RuntimeException('sign');
    return "vapid t=$jwt." . b64u(der_to_raw($der)) . ', k=' . $vapid['public'];
}

/* made once; link() makes sure two requests at the same time end up with the same key */
function vapid(): array
{
    $f = PRIV . '/panou-vapid.json';
    if (!is_file($f)) {
        $k = p256_new();
        if (!openssl_pkey_export($k, $pem)) throw new RuntimeException('export');
        $tmp = "$f." . bin2hex(random_bytes(6));
        $old = umask(0077);
        $ok = @file_put_contents($tmp, json_encode(['public' => b64u(p256_raw($k)), 'pem' => $pem]));
        umask($old);
        if ($ok) { @link($tmp, $f) || is_file($f) || @rename($tmp, $f); }
        @unlink($tmp);
    }
    $v = json_decode((string)@file_get_contents($f), true);
    if (!is_array($v) || !is_string($v['public'] ?? null) || !is_string($v['pem'] ?? null)) throw new ApiError('write-failed', 500);
    return $v;
}

/* ---------------------------------------------------------------- where a push may go */

/* The address comes from the browser, so it must not turn this server against its own network: https, port 443, a real
   host name, and only public IPv4 addresses. The connection then goes to exactly the address checked here. */
function push_target(string $endpoint): ?array
{
    if (strlen($endpoint) > 1500 || !preg_match('#^https://([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?::443)?/[\x21-\x7e]*$#iD', $endpoint, $m)) return null;
    $ips = gethostbynamel($m[1]);
    if (!$ips) return null;
    foreach ($ips as $ip) if (!public_ipv4($ip)) return null;
    return ['host' => $m[1], 'ip' => $ips[0]];
}

function public_ipv4(string $ip): bool
{
    return filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_GLOBAL_RANGE) !== false && (int)explode('.', $ip)[0] < 224;
}

/* ---------------------------------------------------------------- sending */

/* can the answer leave before the push starts? (PHP-FPM or LiteSpeed) If not, notifications stay off: they would hold visitors up */
function push_unready(): string
{
    if (!function_exists('curl_multi_init') || !function_exists('openssl_pkey_derive')) return 'push-missing';
    return function_exists('fastcgi_finish_request') || function_exists('litespeed_finish_request') ? '' : 'push-background';
}

/* after a message or a recommendation has been saved */
function push_later(string $kind): void
{
    if (push_unready() !== '') return;
    register_shutdown_function(function () use ($kind) {
        try {
            function_exists('fastcgi_finish_request') ? fastcgi_finish_request() : litespeed_finish_request();
            push_send($kind, q('SELECT * FROM push_devices ORDER BY id')->fetchAll());
        } catch (Throwable $e) {
            plog('push', 'error ' . get_class($e) . ' ' . basename($e->getFile()) . ':' . $e->getLine(), false);
        }
    });
}

/* All devices at once, with one deadline. Returns id => HTTP status (0: no answer). A device the push service no longer knows is removed. */
function push_send(string $kind, array $devices): array
{
    if (!$devices) return [];
    @set_time_limit(PUSH_SECONDS + 20);
    $vapid = vapid();
    $body = (string)json_encode(['kind' => $kind]);
    $multi = curl_multi_init();
    $open = $status = [];
    $until = microtime(true) + PUSH_SECONDS;
    foreach ($devices as $d) {
        $status[$d['id']] = 0;
        try {
            $to = push_target($d['endpoint']);
            if (!$to) continue;
            $c = curl_init($d['endpoint']);
            curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => push_encrypt($body, unb64u($d['p256dh']), unb64u($d['auth'])),
                CURLOPT_HTTPHEADER => ['Content-Type: application/octet-stream', 'Content-Encoding: aes128gcm', 'TTL: ' . PUSH_TTL, 'Urgency: high', "Topic: $kind",
                    'Authorization: ' . vapid_header($d['endpoint'], $vapid), 'Expect:'],
                CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROXY => '', CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
                CURLOPT_RESOLVE => ["{$to['host']}:443:{$to['ip']}"], CURLOPT_CONNECTTIMEOUT => 4,
                CURLOPT_TIMEOUT_MS => max(1, (int)(($until - microtime(true)) * 1000)), CURLOPT_NOSIGNAL => true,
                CURLOPT_WRITEFUNCTION => fn($c, string $s) => strlen($s)]);   // what it answers is of no use, only the status
            curl_multi_add_handle($multi, $c);
            $open[$d['id']] = $c;
        } catch (Throwable) {}   // one bad device never stops the others
    }
    do {
        $r = curl_multi_exec($multi, $running);
        if ($running) curl_multi_select($multi, 0.5);
    } while ($running && $r === CURLM_OK && microtime(true) < $until + 1);
    foreach ($open as $id => $c) { $status[$id] = (int)curl_getinfo($c, CURLINFO_RESPONSE_CODE); curl_multi_remove_handle($multi, $c); }
    curl_multi_close($multi);
    foreach ($devices as $d) {
        $st = $status[$d['id']];
        if ($st === 404 || $st === 410) q('DELETE FROM push_devices WHERE id = ? AND endpoint = ?', [$d['id'], $d['endpoint']]);
        elseif ($st >= 200 && $st < 300) q('UPDATE push_devices SET sent = ?, failed = 0 WHERE id = ?', [now(), $d['id']]);
        else q('UPDATE push_devices SET failed = ? WHERE id = ?', [now(), $d['id']]);
    }
    plog('push', $kind . ' ' . implode(' ', array_map(fn($id, $st) => "$id:$st", array_keys($status), $status)), false);
    return $status;
}

/* ---------------------------------------------------------------- the devices */

/* which browser this is: the cookie it has kept since its first sign-in, hashed */
function push_browser(): string
{
    $t = cookie_token(KNOWN_COOKIE);
    return $t ? hash('sha256', $t) : '';
}

/* "Ieși" on this device: its notifications stop too */
function push_forget_browser(): void
{
    $b = push_browser();
    if ($b !== '') q('DELETE FROM push_devices WHERE browser = ?', [$b]);
}

/* {endpoint}: what this browser has now, or '' */
function api_push_state(array $s, array $in): array
{
    $why = push_unready();
    if ($why !== '') return ['ok' => true, 'why' => $why, 'on' => false, 'renew' => false, 'devices' => []];
    $e = str_field($in, 'endpoint', 1500);
    $b = push_browser();
    if ($e !== '' && $b !== '') q('UPDATE push_devices SET device = ?, browser = ? WHERE endpoint = ? AND user = ?', [$s['device'], $b, $e, $s['user']]);
    $list = q('SELECT id, endpoint, browser, name, created, sent, failed FROM push_devices WHERE user = ? ORDER BY id', [$s['user']])->fetchAll();
    $on = $renew = false;
    foreach ($list as &$d) {
        $d['current'] = $e !== '' && $d['endpoint'] === $e;
        if ($d['current']) $on = true;
        elseif ($b !== '' && $d['browser'] === $b) $renew = true;   // turned on here, but the browser changed or lost its address since
        unset($d['endpoint'], $d['browser']);
    }
    unset($d);
    return ['ok' => true, 'why' => '', 'key' => vapid()['public'], 'on' => $on, 'renew' => $renew && !$on, 'devices' => $list];
}

function api_push_on(array $s, array $in): array
{
    $why = push_unready();
    if ($why !== '') throw new ApiError($why, 501);
    $e = str_field($in, 'endpoint', 1500);
    $pub = unb64u(str_field($in, 'p256dh', 120));
    $auth = unb64u(str_field($in, 'auth', 40));
    if (strlen($pub) !== 65 || $pub[0] !== "\x04" || strlen($auth) !== 16 || !@openssl_pkey_get_public(p256_public_pem($pub)) || !push_target($e)) throw new ApiError('push-address');
    $b = push_browser();
    db()->exec('BEGIN IMMEDIATE');
    try {
        q("DELETE FROM push_devices WHERE endpoint = ? OR (browser = ? AND browser != '')", [$e, $b]);
        $full = (int)q('SELECT COUNT(*) FROM push_devices')->fetchColumn() >= PUSH_DEVICES;
        if (!$full) q('INSERT INTO push_devices (user, endpoint, p256dh, auth, name, browser, device, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [$s['user'], $e, b64u($pub), b64u($auth), device_name(client_ua()), $b, $s['device'], now()]);
        db()->exec('COMMIT');
    } catch (Throwable $x) {
        db()->exec('ROLLBACK');
        throw $x;
    }
    if ($full) throw new ApiError('push-many', 409);
    plog('push-on');
    return ['ok' => true];
}

function api_push_off(array $s, array $in): array
{
    if (!q('DELETE FROM push_devices WHERE id = ? AND user = ?', [(int)($in['id'] ?? 0), $s['user']])->rowCount()) throw new ApiError('not-found', 404);
    plog('push-off');
    return ['ok' => true];
}

/* a real one to one device, asked for by Daniel: here waiting for the result is the point */
function api_push_test(array $s, array $in): array
{
    $d = q('SELECT * FROM push_devices WHERE id = ? AND user = ?', [(int)($in['id'] ?? 0), $s['user']])->fetchAll();
    if (!$d) throw new ApiError('not-found', 404);
    $st = push_send('test', $d)[$d[0]['id']];
    if ($st === 404 || $st === 410) throw new ApiError('push-gone', 410);
    if ($st < 200 || $st > 299) throw new ApiError('push-failed', 502, ['answer' => $st]);
    return ['ok' => true];
}
