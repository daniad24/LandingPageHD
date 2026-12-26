<?php
/* Panou – the first page: visits (GoatCounter, fetched by the server), messages, last publish, what still needs fixing. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

function gc_get(string $path): ?array
{
    $g = cfg()['goatcounter'] ?? [];
    $token = (string)($g['token'] ?? '');
    $code = (string)($g['code'] ?? 'husanudaniel');
    if ($token === '' || !preg_match('/^[a-z0-9-]{1,50}$/D', $code)) return null;
    $base = (string)($g['api'] ?? "https://$code.goatcounter.com/api/v0");
    // only the real site; a local address is accepted for tests on this computer
    if ($base !== "https://$code.goatcounter.com/api/v0" && !preg_match('#^http://127\.0\.0\.1:\d{2,5}$#D', $base)) return null;
    $ctx = ['http' => ['method' => 'GET', 'header' => "Authorization: Bearer $token\r\nContent-Type: application/json\r\nUser-Agent: husanudaniel-panou",
        'ignore_errors' => true, 'timeout' => 12, 'follow_location' => 0]];
    if (function_exists('curl_init')) {
        $ch = curl_init($base . $path);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 12, CURLOPT_CONNECTTIMEOUT => 6, CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_HTTPHEADER => ["Authorization: Bearer $token", 'Content-Type: application/json', 'User-Agent: husanudaniel-panou'],
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | CURLPROTO_HTTP]);
        $raw = curl_exec($ch);
        $st = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    } else {
        $raw = @file_get_contents($base . $path, false, stream_context_create($ctx));
        $st = preg_match('#^HTTP/\S+\s+(\d{3})#', $http_response_header[0] ?? '', $m) ? (int)$m[1] : 0;
    }
    if ($raw === false || $st !== 200) { plog('goatcounter', (string)$st); return null; }
    $j = json_decode((string)$raw, true);
    return is_array($j) ? $j : null;
}

function visits(): array
{
    $cached = json_decode((string)kv_get('visits', ''), true);
    if (is_array($cached) && ($cached['at'] ?? 0) > now() - 900) return $cached;
    $today = gmdate('Y-m-d');
    $r = ['at' => now(), 'ok' => false];
    $t30 = gc_get('/stats/total?start=' . gmdate('Y-m-d', now() - 29 * 86400) . '&end=' . $today);
    if ($t30 !== null) {
        $days = [];
        foreach (($t30['stats'] ?? []) as $d) if (isset($d['day'])) $days[(string)$d['day']] = (int)($d['daily'] ?? 0);
        ksort($days);
        $r = ['at' => now(), 'ok' => true, 'month' => (int)($t30['total'] ?? array_sum($days)),
            'week' => array_sum(array_slice($days, -7)), 'today' => (int)($days[$today] ?? 0), 'days' => array_values(array_slice($days, -30))];
        $hits = gc_get('/stats/hits?limit=5&start=' . gmdate('Y-m-d', now() - 29 * 86400) . '&end=' . $today);
        $r['top'] = [];
        foreach (($hits['hits'] ?? []) as $h) $r['top'][] = ['path' => (string)($h['path'] ?? ''), 'title' => (string)($h['title'] ?? ''), 'count' => (int)($h['count'] ?? 0)];
        kv_set('visits', json_encode($r));
    } elseif (is_array($cached)) $r = $cached + ['stale' => true];
    return $r;
}

/* what is still provisional or missing; the translations are counted by the page, which knows the fields */
function checklist(array $ro): array
{
    $todo = [];
    $p = is_array($ro['profile'] ?? null) ? $ro['profile'] : [];
    $digits = preg_replace('/\D+/', '', (string)($p['phone'] ?? ''));
    if ($digits === '40700000000' || $digits === '0700000000') $todo[] = ['id' => 'phone', 'text' => 'Telefonul e încă cel generic (+40 700 000 000).', 'go' => 'profile'];
    if (($p['email'] ?? '') === '') $todo[] = ['id' => 'email', 'text' => 'Lipsește adresa de email.', 'go' => 'profile'];
    $quotes = array_filter(is_array($ro['testimonials'] ?? null) ? $ro['testimonials'] : [], fn($t) => is_array($t) && trim((string)($t['quote'] ?? '')) !== '' && ($t['hidden'] ?? false) !== true);
    if (!$quotes) $todo[] = ['id' => 'quotes', 'text' => 'Nu ai nicio recomandare (secțiunea nu apare pe site până nu adaugi una).', 'go' => 'testimonials'];
    $photo = ltrim((string)($p['photo'] ?? ''), '/');
    if ($photo === '') $todo[] = ['id' => 'photo', 'text' => 'Lipsește poza de profil.', 'go' => 'profile'];
    elseif (!preg_match('#^(https?:)?//#', $photo) && !str_contains($photo, '..') && is_file(PUB . '/' . $photo)) {
        $s = @getimagesize(PUB . '/' . $photo);
        if ($s && min($s[0], $s[1]) < 400) $todo[] = ['id' => 'photo', 'text' => "Poza de profil e mică ({$s[0]}×{$s[1]}). Pune una de cel puțin 400×400.", 'go' => 'profile'];
    }
    return $todo;
}

function api_dash(): array
{
    $head = gh_head();
    [$ro] = gh_file('content.json', $head);
    $live = live_version();
    $c = gh_ok(gh('GET', '/git/commits/' . $head), 'commit');
    $state = $live === $head ? 'live' : 'publishing';
    if ($state !== 'live' && preg_match('/^[0-9a-f]{40}$/D', $live)) {
        [$st, $j] = gh('GET', "/compare/$head...$live");
        if ($st === 200 && in_array($j['status'] ?? '', ['ahead', 'identical'], true)) $state = 'live';
    }
    return ['ok' => true, 'visits' => visits(), 'unread' => unread_count(),
        'publish' => ['state' => $state, 'head' => $head, 'live' => $live, 'date' => (string)($c['committer']['date'] ?? $c['author']['date'] ?? ''),
            'message' => (string)($c['message'] ?? '')],
        'todo' => checklist(json_decode((string)$ro, true) ?: [])];
}
