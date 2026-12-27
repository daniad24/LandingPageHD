<?php
/* Panou: the first page. Visits come from GoatCounter through this server, so its token never reaches the browser. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

function gc_get(string $path): ?array
{
    $g = cfg()['goatcounter'] ?? [];
    $code = (string)($g['code'] ?? 'husanudaniel');
    if (!preg_match('/^[a-z0-9-]{1,50}$/D', $code)) return null;
    $base = "https://$code.goatcounter.com/api/v0";
    if (preg_match('#^http://127\.0\.0\.1:\d{2,5}$#D', (string)($g['api'] ?? ''))) $base = $g['api'];   // tests on this computer
    $f = @fopen($base . $path, 'r', false, stream_context_create(['http' => ['timeout' => 8, 'follow_location' => 0, 'ignore_errors' => true,
        'header' => 'Authorization: Bearer ' . $g['token'] . "\r\nContent-Type: application/json\r\nUser-Agent: husanudaniel-panou"]]));
    $st = $f && preg_match('#^HTTP/\S+\s+(\d{3})#', (string)(stream_get_meta_data($f)['wrapper_data'][0] ?? ''), $m) ? (int)$m[1] : 0;
    $raw = $f ? stream_get_contents($f, 1024 * 1024) : false;
    $j = $raw !== false && $st === 200 ? json_decode($raw, true) : null;
    if (!is_array($j)) plog('goatcounter-failed', (string)$st, false);
    return is_array($j) ? $j : null;
}

/* Asked at most every 15 minutes (5 after a failure); the last good numbers stay on screen, marked as older. */
function api_visits(): array
{
    if ((string)(cfg()['goatcounter']['token'] ?? '') === '') return ['ok' => true, 'state' => 'no-token'];
    $c = json_decode((string)kv_get('visits', ''), true) ?: [];
    if (($c['next'] ?? 0) <= now()) {
        $c['next'] = now() + 300;
        kv_set('visits', json_encode($c));
        $range = 'start=' . gmdate('Y-m-d', now() - 29 * 86400) . '&end=' . gmdate('Y-m-d');
        $t = gc_get("/stats/total?$range");
        if ($t !== null) {
            $days = [];
            for ($i = 29; $i >= 0; $i--) $days[gmdate('Y-m-d', now() - $i * 86400)] = 0;
            foreach (is_array($t['stats'] ?? null) ? $t['stats'] : [] as $d) if (isset($days[$d['day'] ?? ''])) $days[$d['day']] = (int)($d['daily'] ?? 0);
            $top = [];
            $hits = gc_get("/stats/hits?limit=5&$range");
            foreach (is_array($hits['hits'] ?? null) ? $hits['hits'] : [] as $x) $top[] = ['path' => (string)($x['path'] ?? ''), 'count' => (int)($x['count'] ?? 0)];
            $c = ['at' => now(), 'next' => now() + 900, 'days' => array_values($days), 'top' => array_slice($top, 0, 5)];
            kv_set('visits', json_encode($c));
        }
    }
    if (!isset($c['days'])) return ['ok' => true, 'state' => 'failed'];
    return ['ok' => true, 'state' => $c['at'] < now() - 1200 ? 'old' : 'ok', 'at' => $c['at'], 'days' => $c['days'], 'top' => $c['top'],
        'today' => $c['days'][29], 'week' => array_sum(array_slice($c['days'], -7)), 'month' => array_sum($c['days'])];
}

/* What is still provisional or missing on the site; missing translations are counted by the page, which knows the fields. */
function checklist(array $ro): array
{
    $todo = [];
    $p = is_array($ro['profile'] ?? null) ? $ro['profile'] : [];
    $digits = preg_replace('/\D+/', '', (string)($p['phone'] ?? ''));
    if (in_array($digits, ['40700000000', '0700000000'], true)) $todo[] = ['text' => 'Telefonul e încă cel generic.', 'go' => 'profile'];
    if (($p['email'] ?? '') === '') $todo[] = ['text' => 'Lipsește adresa de email.', 'go' => 'profile'];
    $quotes = array_filter(is_array($ro['testimonials'] ?? null) ? $ro['testimonials'] : [],
        fn($t) => is_array($t) && trim((string)($t['quote'] ?? '')) !== '' && ($t['hidden'] ?? false) !== true);
    if (!$quotes) $todo[] = ['text' => 'Nu ai nicio recomandare (secțiunea nu apare pe site până nu ai una).', 'go' => '@recomandari'];
    $photo = ltrim((string)($p['photo'] ?? ''), '/');
    if ($photo === '') $todo[] = ['text' => 'Lipsește poza de profil.', 'go' => 'profile'];
    elseif (upload_path_ok($photo) && ($s = @getimagesize(PUB . "/$photo")) && min($s[0], $s[1]) < 400)
        $todo[] = ['text' => "Poza de profil e mică ({$s[0]}×{$s[1]}). Pune una de cel puțin 400×400.", 'go' => 'profile'];
    return $todo;
}

function api_dash(): array
{
    $m = q("SELECT COUNT(*) AS n, COALESCE(SUM(mailed = 0 AND status != 'archived'), 0) AS f FROM messages")->fetch();
    return ['ok' => true, 'unread' => unread_count(), 'waiting' => waiting_count(), 'failed' => (int)$m['f'], 'stored' => (int)$m['n'], 'max' => MSG_STORED,
        'todo' => checklist(json_decode(content_read()['ro'], true) ?: []), 'site' => site_state()];
}
