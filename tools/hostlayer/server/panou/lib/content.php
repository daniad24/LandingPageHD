<?php
/* Panou: content.json (Romanian, everything) + content.en.json (only what differs in English), edited and saved together. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

const LISTS = ['social', 'stats', 'experience', 'education', 'skills', 'projects', 'testimonials'];
const FILES = ['ro' => 'content.json', 'en' => 'content.en.json'];

function api_content_get(): array
{
    $head = gh_head();
    $out = ['ok' => true, 'head' => $head, 'sha' => []];
    foreach (FILES as $k => $path) {
        [$text, $sha] = gh_file($path, $head);
        if ($text === null && $k === 'ro') throw new ApiError('github-error', 502);
        $out[$k] = $text ?? "{}\n";
        $out['sha'][$k] = $sha;
    }
    return $out;
}

/* Checks the shape before anything is written: valid JSON objects, the lists the site needs, English lists no longer
   than the Romanian ones (they are matched by position), only plain values, nothing huge. */
function check_content(string $roText, string $enText): void
{
    foreach ([$roText, $enText] as $t) if (strlen($t) > 1024 * 1024) throw new ApiError('too-large', 413);
    $ro = json_decode($roText, false);
    $en = json_decode($enText, false);
    if (!($ro instanceof stdClass) || !($en instanceof stdClass)) throw new ApiError('bad-content');
    if (!(($ro->profile ?? null) instanceof stdClass) || !is_array($ro->projects ?? null)) throw new ApiError('bad-content');
    foreach (LISTS as $k) {
        foreach (['ro' => $ro, 'en' => $en] as $side => $o) {
            if (!property_exists($o, $k)) continue;
            if (!is_array($o->$k)) throw new ApiError('bad-content', 400, ['where' => "$side.$k"]);
            foreach ($o->$k as $item) if (!($item instanceof stdClass)) throw new ApiError('bad-content', 400, ['where' => "$side.$k"]);
        }
        if (property_exists($en, $k) && count($en->$k) > count($ro->$k ?? [])) throw new ApiError('misaligned', 400, ['where' => $k]);
    }
    $roSteps = $ro->approach->steps ?? [];
    $enSteps = $en->approach->steps ?? [];
    if (is_array($enSteps) && is_array($roSteps) && count($enSteps) > count($roSteps)) throw new ApiError('misaligned', 400, ['where' => 'approach']);
    $walk = function ($v, int $depth) use (&$walk): void {
        if ($depth > 8) throw new ApiError('bad-content');
        if (is_string($v)) { if (strlen($v) > 30000) throw new ApiError('too-long'); return; }
        if (is_array($v) || $v instanceof stdClass) { foreach ((array)$v as $x) $walk($x, $depth + 1); return; }
        if (!is_bool($v) && !is_int($v) && !is_float($v) && $v !== null) throw new ApiError('bad-content');
    };
    $walk($ro, 0);
    $walk($en, 0);
}

/* What changed between two versions of a file, in words the panel can show (section + how many entries). */
function describe_changes(?string $a, ?string $b): array
{
    $x = json_decode((string)$a, true) ?: [];
    $y = json_decode((string)$b, true) ?: [];
    $out = [];
    foreach (array_unique(array_merge(array_keys($x), array_keys($y))) as $k) {
        if (($x[$k] ?? null) === ($y[$k] ?? null)) continue;
        $d = ['section' => $k];
        if (is_array($x[$k] ?? null) && array_is_list($x[$k]) && is_array($y[$k] ?? null) && array_is_list($y[$k])) {
            $d['before'] = count($x[$k]);
            $d['after'] = count($y[$k]);
            $changed = [];
            for ($i = 0; $i < min(count($x[$k]), count($y[$k])); $i++) if ($x[$k][$i] !== $y[$k][$i]) $changed[] = $i;
            $d['changed'] = $changed;
        }
        $out[] = $d;
    }
    return $out;
}

function api_content_save(array $s, array $in, bool $retry = true): array
{
    $roText = str_field($in, 'ro', 1024 * 1024);
    $enText = str_field($in, 'en', 1024 * 1024);
    check_content($roText, $enText);
    $base = $in['base'] ?? [];
    $head = gh_head();
    $cur = [];
    $conflict = [];
    foreach (FILES as $k => $path) {
        [$text, $sha] = gh_file($path, $head);
        $cur[$k] = ['text' => $text, 'sha' => $sha];
        if (($base[$k] ?? null) !== $sha) {
            $conflict[] = ['file' => $k, 'changes' => describe_changes(is_string($base[$k] ?? null) ? gh_blob_text($base[$k]) : null, $text)];
        }
    }
    if ($conflict) {
        plog('save-conflict');
        throw new ApiError('conflict', 409, ['conflict' => $conflict, 'head' => $head,
            'current' => ['ro' => $cur['ro']['text'], 'en' => $cur['en']['text'] ?? "{}\n", 'sha' => ['ro' => $cur['ro']['sha'], 'en' => $cur['en']['sha']]]]);
    }
    $changes = [];
    if ($roText !== $cur['ro']['text']) $changes['content.json'] = $roText;
    if ($enText !== $cur['en']['text']) $changes['content.en.json'] = $enText;
    if (!$changes) return ['ok' => true, 'code' => 'nochange', 'head' => $head];
    $what = count($changes) === 2 ? 'RO + EN' : (isset($changes['content.json']) ? 'RO' : 'EN');
    try {
        $sha = gh_commit($changes, "Panou: actualizare conținut ($what)", $head);
    } catch (ApiError $e) {
        if ($e->why === 'moved' && $retry) return api_content_save($s, $in, false);   // someone pushed elsewhere: check again
        throw $e;
    }
    $after = ['ro' => $cur['ro']['sha'], 'en' => $cur['en']['sha']];
    foreach (FILES as $k => $path) if (isset($changes[$path])) $after[$k] = git_blob_sha($changes[$path]);
    return ['ok' => true, 'code' => 'saved', 'sha' => $sha, 'base' => $after];
}

function git_blob_sha(string $bytes): string
{
    return sha1('blob ' . strlen($bytes) . "\0" . $bytes);
}

function live_version(): string
{
    $v = @file_get_contents(PUB . '/version.txt', false, null, 0, 100);
    return $v === false ? '' : trim($v);
}

/* saved → publishing → live (the site's version.txt contains this commit) or failed (a workflow for it failed). */
function api_status(array $in): array
{
    $sha = (string)($in['sha'] ?? '');
    if (!preg_match('/^[0-9a-f]{40}$/D', $sha)) throw new ApiError('bad-request');
    $live = live_version();
    if ($live === $sha) return ['ok' => true, 'state' => 'live', 'live' => $live];
    if (preg_match('/^[0-9a-f]{40}$/D', $live)) {
        [$st, $j] = gh('GET', "/compare/$sha...$live");
        if ($st === 200 && in_array($j['status'] ?? '', ['ahead', 'identical'], true)) return ['ok' => true, 'state' => 'live', 'live' => $live];
    }
    [$st, $j] = gh('GET', "/actions/runs?head_sha=$sha&per_page=20");
    $runs = $st === 200 ? ($j['workflow_runs'] ?? []) : [];
    foreach ($runs as $r) {
        if (in_array($r['conclusion'] ?? '', ['failure', 'timed_out', 'startup_failure'], true)) {
            return ['ok' => true, 'state' => 'failed', 'workflow' => (string)($r['name'] ?? ''), 'url' => (string)($r['html_url'] ?? '')];
        }
    }
    return ['ok' => true, 'state' => 'publishing', 'live' => $live, 'runs' => count($runs)];
}

function api_history(): array
{
    $seen = [];
    foreach (FILES as $path) {
        [$st, $list] = gh('GET', '/commits?sha=' . BRANCH . '&path=' . $path . '&per_page=20');
        if ($st !== 200 || !is_array($list)) continue;
        foreach ($list as $c) {
            $sha = (string)($c['sha'] ?? '');
            if (!preg_match('/^[0-9a-f]{40}$/D', $sha)) continue;
            $seen[$sha] = ['sha' => $sha, 'message' => mb_substr(strtok((string)($c['commit']['message'] ?? ''), "\n"), 0, 140),
                'date' => (string)($c['commit']['committer']['date'] ?? $c['commit']['author']['date'] ?? ''),
                'author' => (string)($c['commit']['author']['name'] ?? '')];
        }
    }
    usort($seen, fn($a, $b) => strcmp($b['date'], $a['date']));
    return ['ok' => true, 'versions' => array_slice(array_values($seen), 0, 20), 'live' => live_version()];
}

/* Puts content.json + content.en.json back as they were at an earlier commit, as a new commit (history is never rewritten). */
function api_restore(array $s, array $in): array
{
    $sha = (string)($in['sha'] ?? '');
    if (!preg_match('/^[0-9a-f]{40}$/D', $sha)) throw new ApiError('bad-request');
    [$ro] = gh_file('content.json', $sha);
    [$en] = gh_file('content.en.json', $sha);
    if ($ro === null) throw new ApiError('not-found', 404);
    $en ??= "{}\n";
    check_content($ro, $en);
    $head = gh_head();
    $changes = [];
    foreach (['content.json' => $ro, 'content.en.json' => $en] as $p => $t) {
        [$curText] = gh_file($p, $head);
        if ($curText !== $t) $changes[$p] = $t;
    }
    if (!$changes) return ['ok' => true, 'code' => 'nochange'];
    $date = substr((string)($in['date'] ?? ''), 0, 10);
    $new = gh_commit($changes, 'Panou: revenire la conținutul din ' . (preg_match('/^\d{4}-\d\d-\d\d$/', $date) ? $date . ' ' : '') . '(' . substr($sha, 0, 7) . ')', $head);
    plog('restore', substr($sha, 0, 12));
    return ['ok' => true, 'code' => 'saved', 'sha' => $new];
}
