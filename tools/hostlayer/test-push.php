<?php
/* php tools/hostlayer/test-push.php : the panel's push encryption against the example in RFC 8291 (section 5, appendix A),
   the VAPID signature, and the addresses a push may go to. Needs no network and no account. */
declare(strict_types=1);
define('PANOU', 1);
define('PRIV', sys_get_temp_dir() . '/panou-push-' . bin2hex(random_bytes(4)));
mkdir(PRIV, 0700);
require __DIR__ . '/server/panou/lib/core.php';
require __DIR__ . '/server/panou/lib/passkey.php';require __DIR__ . '/server/panou/lib/push.php';
$bad = 0;
function check(string $what, bool $ok): void { global $bad; if (!$ok) $bad++; echo $ok ? "  ok  $what\n" : "  BAD $what\n"; }
function private_key(string $d, string $pub): OpenSSLAsymmetricKey
{
    $der = hex2bin('30770201010420') . $d . hex2bin('a00a06082a8648ce3d030107a144034200') . $pub;
    return openssl_pkey_get_private("-----BEGIN EC PRIVATE KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END EC PRIVATE KEY-----\n");
}

$as = private_key(unb64u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
    unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'));
$got = push_encrypt('When I grow up, I want to be a watermelon',
    unb64u('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'), unb64u('BTBZMqHH6r4Tts7J_aSIgg'), $as, unb64u('DGv6ra1nlYgDCS1FRnbzlw'));
// header and ciphertext exactly as printed in appendix A
check('RFC 8291 example, byte for byte', $got === unb64u('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8')
    . unb64u('8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ'));
$ua = unb64u('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4');
check('without a given key and salt, every push is different', push_encrypt('x', $ua, str_repeat('a', 16)) !== push_encrypt('x', $ua, str_repeat('a', 16)));

$v = vapid();
check('the VAPID key is made once, readable only by the owner', $v === vapid() && (fileperms(PRIV . '/panou-vapid.json') & 0777) === 0600 && count(scandir(PRIV)) === 3);
$good = 0;
for ($i = 0; $i < 300; $i++) {   // enough to meet numbers that start with zeros
    preg_match('/^vapid t=([^.]+\.([^.]+))\.([^,]+), k=(.+)$/D', vapid_header('https://push.example.com/a/b', $v), $m);
    $s = unb64u($m[3]);
    $int = fn(string $n) => (function ($n) { $n = ltrim($n, "\0"); if (ord($n[0]) > 127) $n = "\0$n"; return "\x02" . chr(strlen($n)) . $n; })($n);
    $der = $int(substr($s, 0, 32)) . $int(substr($s, 32));
    $c = json_decode(unb64u($m[2]), true);
    if (strlen($s) === 64 && openssl_verify($m[1], "\x30" . chr(strlen($der)) . $der, p256_public_pem(unb64u($m[4])), OPENSSL_ALGO_SHA256) === 1
        && $c['aud'] === 'https://push.example.com' && $c['exp'] > time() && $c['exp'] <= time() + 86400) $good++;
}
check("300 VAPID signatures verify, for the right address, under 24 hours ($good)", $good === 300);

foreach (['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '192.0.2.1', '::1'] as $ip) check("not public: $ip", !public_ipv4($ip));
check('public: 142.250.1.1, 17.57.144.1', public_ipv4('142.250.1.1') && public_ipv4('17.57.144.1'));
foreach (['http://push.example.com/x', 'https://127.0.0.1/x', 'https://2130706433/x', 'https://0x7f.1/x', 'https://[::1]/x', 'https://localhost/x', 'https://push.example.com:8443/x',
    'https://a@push.example.com/x', 'https://push.example.com@127.0.0.1/x', "https://push.example.com/x\n", 'file:///etc/passwd', 'https://push.example.com', ''] as $u) check('refused: ' . json_encode($u), push_target($u) === null);
array_map('unlink', glob(PRIV . '/*'));
rmdir(PRIV);
echo $bad ? "BAD $bad\n" : "all good\n";
exit($bad ? 1 : 0);
