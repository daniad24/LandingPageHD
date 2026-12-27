<?php
/* Panou: content.json (Romanian, everything) + content.en.json (only what differs in English), kept on this server.
   A save is checked, written with a lock and is on the site at once. Every version is kept in private/panou.sqlite.
   The first change made here writes private/content-owner.json: from then on the receiver (_deploy/) leaves content.json,
   content.en.json and assets/uploads/ alone, on upload and on rollback. To give them back to GitHub: delete that file. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

const LISTS = ['social', 'stats', 'experience', 'education', 'skills', 'projects', 'testimonials'];
const FILES = ['ro' => 'content.json', 'en' => 'content.en.json'];
const KEEP_VERSIONS = 300;
const OWNER_FILE = PRIV . '/content-owner.json';
const PENDING_FILE = PRIV . '/content-pending.json';

/* ---------------------------------------------------------------- lock, reading, writing */

/* One writer at a time, shared with the receiver. Held until the request ends. */
function content_lock(): void
{
    static $lock = null;
    if ($lock) return;
    $f = @fopen(PRIV . '/content.lock', 'c');
    if (!$f) throw new ApiError('server-error', 500);
    for ($i = 0; !flock($f, LOCK_EX | LOCK_NB); $i++) {
        if ($i >= 100) throw new ApiError('busy', 409);
        usleep(100_000);
    }
    $lock = $f;
    finish_pending();
}

function write_file(string $path, string $bytes, int $mode = 0644): void
{
    $dir = dirname($path);
    if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) throw new ApiError('write-failed', 500);
    $tmp = PRIV . '/.new-' . bin2hex(random_bytes(6));   // never half a file in the web root
    if (@file_put_contents($tmp, $bytes) !== strlen($bytes) || !@chmod($tmp, $mode) || !@rename($tmp, $path)) {
        @unlink($tmp);
        throw new ApiError('write-failed', 500);
    }
}

function content_version(string $ro, string $en): string { return substr(hash('sha256', $ro . "\0" . $en), 0, 16); }

function content_read(): array
{
    $ro = @file_get_contents(PUB . '/content.json');
    if ($ro === false) throw new ApiError('no-content', 500);
    $en = is_file(PUB . '/content.en.json') ? @file_get_contents(PUB . '/content.en.json') : "{}\n";
    if ($en === false) throw new ApiError('no-content', 500);
    return ['ro' => $ro, 'en' => $en, 'version' => content_version($ro, $en)];
}

/* The receiver on this server must know about content-owner.json; an older one would overwrite what is saved here. */
function claim_content(): void
{
    if (is_file(OWNER_FILE)) return;
    $r = PUB . '/_deploy/index.php';
    if (is_file($r) && !str_contains((string)@file_get_contents($r), 'content-owner.json')) throw new ApiError('receiver-old', 409);
    write_file(OWNER_FILE, json_encode(['owner' => 'server', 'since' => gmdate('Y-m-d\TH:i:s\Z')]) . "\n", 0600);
    plog('content-owner', 'server');
}

function keep_version(string $ro, string $en, string $user, string $note, ?int $at = null): void
{
    $v = content_version($ro, $en);
    if (q('SELECT version FROM versions ORDER BY id DESC LIMIT 1')->fetchColumn() === $v) return;
    $s = db()->prepare('INSERT INTO versions (at, user, version, note, ro, en) VALUES (?, ?, ?, ?, ?, ?)');
    foreach ([$at ?? now(), $user, $v, $note] as $i => $x) $s->bindValue($i + 1, $x);
    $s->bindValue(5, gzencode($ro), PDO::PARAM_LOB);
    $s->bindValue(6, gzencode($en), PDO::PARAM_LOB);
    $s->execute();
    q('DELETE FROM versions WHERE id NOT IN (SELECT id FROM versions ORDER BY id DESC LIMIT ' . KEEP_VERSIONS . ')');
}

/* Two files cannot be swapped in one step: the pair is written to private/ first, and if the server stops half-way
   the next request that takes the lock finishes the job. */
function content_write(string $ro, string $en, string $user, string $note): string
{
    claim_content();
    $cur = content_read();
    keep_version($cur['ro'], $cur['en'], '', 'Versiunea de dinainte');
    write_file(PENDING_FILE, json_encode(['ro' => $ro, 'en' => $en, 'user' => $user, 'note' => $note, 'at' => now()], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR), 0600);
    finish_pending();
    return content_version($ro, $en);
}

function finish_pending(): void
{
    if (!is_file(PENDING_FILE)) return;
    $p = json_decode((string)file_get_contents(PENDING_FILE), true);
    if (is_array($p) && is_string($p['ro'] ?? null) && is_string($p['en'] ?? null)) {
        write_file(PUB . '/content.en.json', $p['en']);
        write_file(PUB . '/content.json', $p['ro']);
        keep_version($p['ro'], $p['en'], (string)($p['user'] ?? ''), (string)($p['note'] ?? ''), (int)($p['at'] ?? now()));
    }
    if (!@unlink(PENDING_FILE)) throw new ApiError('write-failed', 500);
}

/* ---------------------------------------------------------------- what the panel says about the site */

/* assets/cv/build.json is written with the PDFs and project pages: the content they were made from, and whether the
   builder reads this server ("server") or still the files in GitHub ("repo"). */
function site_state(): array
{
    $b = json_decode((string)@file_get_contents(PUB . '/assets/cv/build.json'), true);
    $b = is_array($b) ? $b : [];
    $follows = ($b['source'] ?? '') === 'server';
    $host = strtolower(preg_replace('/:\d+$/', '', (string)($_SERVER['HTTP_HOST'] ?? '')));
    try { $v = content_read()['version']; } catch (ApiError) { $v = ''; }
    return ['test' => !$follows && !in_array($host, ['husanudaniel.ro', 'www.husanudaniel.ro'], true),
        'owner' => is_file(OWNER_FILE) ? 'server' : 'repo', 'version' => $v,
        'pdf' => ['follows' => $follows, 'current' => $v !== '' && ($b['content'] ?? '') === $v,
            'built' => is_string($b['time'] ?? null) ? $b['time'] : null]];
}

function api_content_get(): array
{
    content_lock();
    $c = content_read();
    return ['ok' => true] + $c + ['site' => site_state()];
}

/* ---------------------------------------------------------------- checks */

/* Valid JSON objects, the lists the site needs, English lists no longer than the Romanian ones (they are matched by
   position), only plain values, nothing huge. */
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
    $steps = [];
    foreach (['ro' => $ro, 'en' => $en] as $side => $o) {
        $a = $o->approach ?? null;
        if ($a !== null && !($a instanceof stdClass)) throw new ApiError('bad-content', 400, ['where' => "$side.approach"]);
        $steps[$side] = $a->steps ?? [];
        if (!is_array($steps[$side])) throw new ApiError('bad-content', 400, ['where' => "$side.approach"]);
    }
    if (count($steps['en']) > count($steps['ro'])) throw new ApiError('misaligned', 400, ['where' => 'approach']);
    $walk = function ($v, int $depth) use (&$walk): void {
        if ($depth > 8) throw new ApiError('bad-content');
        if (is_string($v)) { if (strlen($v) > 30000) throw new ApiError('too-long'); return; }
        if (is_array($v) || $v instanceof stdClass) { foreach ((array)$v as $x) $walk($x, $depth + 1); }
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
            $d['changed'] = 0;
            for ($i = 0; $i < min($d['before'], $d['after']); $i++) if ($x[$k][$i] !== $y[$k][$i]) $d['changed']++;
        }
        $out[] = $d;
    }
    return $out;
}

/* ---------------------------------------------------------------- save, history, restore */

function version_texts(string $col, string|int $val): ?array
{
    $r = q("SELECT ro, en, at FROM versions WHERE $col = ? ORDER BY id DESC LIMIT 1", [$val])->fetch();
    return $r ? ['ro' => (string)gzdecode((string)$r['ro']), 'en' => (string)gzdecode((string)$r['en']), 'at' => (int)$r['at']] : null;
}

function api_content_save(array $s, array $in): array
{
    $ro = str_field($in, 'ro', 1024 * 1024);
    $en = str_field($in, 'en', 1024 * 1024);
    check_content($ro, $en);
    content_lock();
    $cur = content_read();
    if (($in['base'] ?? null) !== $cur['version']) {
        $old = is_string($in['base'] ?? null) ? version_texts('version', $in['base']) : null;
        plog('save-conflict');
        throw new ApiError('conflict', 409, ['current' => $cur, 'changes' => [
            'known' => $old !== null,
            'ro' => $old ? describe_changes($old['ro'], $cur['ro']) : [],
            'en' => $old ? describe_changes($old['en'], $cur['en']) : []]]);
    }
    if ($ro === $cur['ro'] && $en === $cur['en']) return ['ok' => true, 'code' => 'nochange', 'version' => $cur['version']];
    $what = ($ro !== $cur['ro'] ? 'RO' : '') . ($ro !== $cur['ro'] && $en !== $cur['en'] ? ' + ' : '') . ($en !== $cur['en'] ? 'EN' : '');
    $v = content_write($ro, $en, $s['user'], "Salvare din panou ($what)");
    plog('content-saved', $v);
    return ['ok' => true, 'code' => 'saved', 'version' => $v, 'site' => site_state()];
}

function api_history(): array
{
    return ['ok' => true, 'versions' => q('SELECT id, at, version, note FROM versions ORDER BY id DESC LIMIT 50')->fetchAll(),
        'current' => content_read()['version']];
}

/* An earlier version becomes the content again, as a new save; deleted files it needs come back from private/trash/. */
function api_restore(array $s, array $in): array
{
    $old = version_texts('id', (int)($in['id'] ?? 0));
    if (!$old) throw new ApiError('not-found', 404);
    check_content($old['ro'], $old['en']);
    content_lock();
    if (($in['base'] ?? null) !== content_read()['version']) throw new ApiError('moved', 409);
    $missing = [];
    foreach (array_keys(media_usage(json_decode($old['ro'], true), json_decode($old['en'], true))) as $p) {
        if (!upload_path_ok($p) || is_file(PUB . "/$p")) continue;
        if (!restore_upload($p)) $missing[] = $p;
    }
    $when = (new DateTime('@' . $old['at']))->setTimezone(new DateTimeZone('Europe/Bucharest'))->format('d.m.Y H:i');
    $v = content_write($old['ro'], $old['en'], $s['user'], "Revenire la versiunea din $when");
    plog('content-restored', $v);
    return ['ok' => true, 'version' => $v, 'missing' => $missing];
}
