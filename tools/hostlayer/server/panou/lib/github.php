<?php
/* Panou: GitHub, used only from the server, only for REPO, and only for the paths in gh_allowed(). */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

function gh_allowed(string $path): bool
{
    return $path === 'content.json' || $path === 'content.en.json'
        || (bool)preg_match('#^assets/uploads/[a-z0-9][a-z0-9_-]{0,79}\.(webp|jpg|png|mp4|pdf)$#D', $path);
}

function gh_assert(string $path): void
{
    if (!gh_allowed($path)) { plog('github-path-refused'); throw new ApiError('path-not-allowed', 403); }
}

function gh_base(): string
{
    $b = (string)(cfg()['github']['api'] ?? 'https://api.github.com');
    // only the real API; a local address is accepted for tests on this computer (http://127.0.0.1:port)
    if ($b !== 'https://api.github.com' && !preg_match('#^http://127\.0\.0\.1:\d{2,5}$#D', $b)) throw new ApiError('github-config', 500);
    return $b;
}

/** @return array{0:int,1:mixed} */
function gh(string $method, string $path, ?array $body = null, bool $repo = true): array
{
    $url = gh_base() . ($repo ? '/repos/' . REPO : '') . $path;
    $headers = ['Authorization: Bearer ' . gh_token(), 'Accept: application/vnd.github+json',
        'X-GitHub-Api-Version: 2022-11-28', 'User-Agent: husanudaniel-panou'];
    $payload = $body === null ? null : json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($payload !== null) $headers[] = 'Content-Type: application/json';
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $headers,
            CURLOPT_TIMEOUT => 40, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | CURLPROTO_HTTP]);
        if ($payload !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
        $raw = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        if ($raw === false) { plog('github-unreachable'); throw new ApiError('github-unreachable', 502); }
    } else {
        $ctx = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $headers), 'content' => $payload ?? '',
            'ignore_errors' => true, 'timeout' => 40, 'follow_location' => 0]]);
        $raw = @file_get_contents($url, false, $ctx);
        if ($raw === false) { plog('github-unreachable'); throw new ApiError('github-unreachable', 502); }
        $status = preg_match('#^HTTP/\S+\s+(\d{3})#', $http_response_header[0] ?? '', $m) ? (int)$m[1] : 0;
    }
    $json = json_decode((string)$raw, true);
    if ($status === 401 || ($status === 403 && !str_contains((string)$raw, 'rate limit'))) {
        plog('github-denied', (string)$status);
        throw new ApiError('github-denied', 502);
    }
    return [$status, $json];
}

function gh_ok(array $r, string $what): array
{
    [$status, $json] = $r;
    if ($status < 200 || $status >= 300 || !is_array($json)) {
        plog('github-error', "$what $status");
        throw new ApiError('github-error', 502);
    }
    return $json;
}

function gh_head(): string
{
    $j = gh_ok(gh('GET', '/git/ref/heads/' . BRANCH), 'ref');
    $sha = (string)($j['object']['sha'] ?? '');
    if (!preg_match('/^[0-9a-f]{40}$/D', $sha)) throw new ApiError('github-error', 502);
    return $sha;
}

/** A file at a commit: [text or null when missing, blob sha or null]. */
function gh_file(string $path, string $ref): array
{
    gh_assert($path);
    if (!preg_match('/^[0-9a-f]{40}$/D', $ref)) throw new ApiError('bad-request');
    [$status, $j] = gh('GET', '/contents/' . $path . '?ref=' . $ref);
    if ($status === 404) return [null, null];
    $j = gh_ok([$status, $j], 'contents');
    if (($j['encoding'] ?? '') !== 'base64' || !is_string($j['content'] ?? null)) {
        // over 1 MB the contents API leaves the content out: read the blob instead
        $b = gh_ok(gh('GET', '/git/blobs/' . $j['sha']), 'blob');
        return [base64_decode((string)$b['content']), (string)$j['sha']];
    }
    return [base64_decode(str_replace("\n", '', $j['content'])), (string)$j['sha']];
}

function gh_blob_text(string $sha): ?string
{
    if (!preg_match('/^[0-9a-f]{40}$/D', $sha)) return null;
    [$status, $j] = gh('GET', '/git/blobs/' . $sha);
    return $status === 200 && is_array($j) ? base64_decode((string)$j['content']) : null;
}

/* One commit with every change, on top of $head; the branch moves only if nobody pushed in between (no force).
   $changes: path => new bytes, or null to delete. Returns the new commit sha; ApiError('moved', 409) if main moved. */
function gh_commit(array $changes, string $message, string $head): string
{
    foreach (array_keys($changes) as $p) gh_assert((string)$p);
    $commit = gh_ok(gh('GET', '/git/commits/' . $head), 'commit');
    $tree = [];
    foreach ($changes as $p => $bytes) {
        if ($bytes === null) { $tree[] = ['path' => $p, 'mode' => '100644', 'type' => 'blob', 'sha' => null]; continue; }
        $blob = gh_ok(gh('POST', '/git/blobs', ['content' => base64_encode($bytes), 'encoding' => 'base64']), 'blob');
        $tree[] = ['path' => $p, 'mode' => '100644', 'type' => 'blob', 'sha' => $blob['sha']];
    }
    $t = gh_ok(gh('POST', '/git/trees', ['base_tree' => $commit['tree']['sha'], 'tree' => $tree]), 'tree');
    $c = gh_ok(gh('POST', '/git/commits', ['message' => $message, 'tree' => $t['sha'], 'parents' => [$head]]), 'new-commit');
    [$status, $j] = gh('PATCH', '/git/refs/heads/' . BRANCH, ['sha' => $c['sha'], 'force' => false]);
    if ($status === 409 || $status === 422) throw new ApiError('moved', 409);
    gh_ok([$status, $j], 'update-ref');
    plog('commit', substr((string)$c['sha'], 0, 12) . ' ' . count($changes) . ' file(s)');
    return (string)$c['sha'];
}

/* the token in use; gh_try_token() swaps in a new one for one check */
function gh_token(?string $set = null, bool $clear = false): string
{
    static $override = null;
    if ($clear) $override = null;
    elseif ($set !== null) $override = $set;
    return $override ?? (string)(cfg()['github']['token'] ?? '');
}

/* a new token is kept only if it can write to this repository (and only this one is ever asked about) */
function gh_try_token(string $tok): void
{
    gh_token($tok);
    try {
        [$st, $j] = gh('GET', '');
    } catch (ApiError $e) {
        throw new ApiError('bad-token', 400);
    } finally {
        gh_token(null, true);
    }
    if ($st !== 200 || empty($j['permissions']['push'])) throw new ApiError('bad-token', 400);
}

/* Cont: "is the link to GitHub working?" – reads where main is and that content.json is there; nothing else */
function api_github_check(): array
{
    $head = gh_head();
    [$bytes, $sha] = gh_file('content.json', $head);
    if ($bytes === null) throw new ApiError('github-error', 502);
    return ['ok' => true, 'head' => substr($head, 0, 7), 'content' => substr((string)$sha, 0, 7)];
}
