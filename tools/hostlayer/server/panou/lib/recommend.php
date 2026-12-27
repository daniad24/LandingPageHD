<?php
/* Panou: recommendations from clients. Daniel makes a personal link (/recomandare/#<token>); the client writes, sees the
   exact preview, agrees and sends; it waits here until Daniel approves it, and only then goes into content.json.
   The token is random (256 bits) and kept only as a hash. Opening the link changes nothing; sending uses it up. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

const INVITES_OPEN = 50;
/* What the client agrees to. The page shows this very text and sends it back, so what is saved is what was read. */
const CONSENT = [
    'ro' => 'Sunt de acord ca textul, numele, funcția și firma mea, așa cum le-am scris mai sus, să apară public pe husanudaniel.ro, inclusiv traduse în engleză.',
    'en' => 'I agree that my text, name, role and company, as written above, may appear publicly on husanudaniel.ro, including translated into Romanian.',
];

function rec_line(array $in, string $k, int $max, bool $need): string
{
    $v = $in[$k] ?? '';
    if (!is_string($v) || !mb_check_encoding($v, 'UTF-8')) throw new ApiError('invalid');
    $v = (string)preg_replace('/[\x00-\x1F\x7F\x{200B}\x{202A}-\x{202E}\x{2060}-\x{2069}\x{FEFF}]/u', ' ', $v);
    $v = trim((string)preg_replace('/\s+/u', ' ', $v));
    if (mb_strlen($v) > $max || ($need && $v === '')) throw new ApiError('invalid');
    return $v;
}

/* ---------------------------------------------------------------- public: the client's side */

/* A wrong token costs one lookup and writes nothing, so there is no counter a stranger could fill to lock a client out. */
function invite_by_token(array $in): array
{
    $t = $in['token'] ?? '';
    $i = is_string($t) && preg_match('/^[A-Za-z0-9_-]{43}$/D', $t) ? q('SELECT * FROM invites WHERE token = ?', [hash('sha256', $t)])->fetch() : false;
    if (!$i) throw new ApiError('unknown', 404);
    return $i;
}

function invite_state(array $i): string { return $i['state'] === 'open' && (int)$i['expires'] <= now() ? 'expired' : (string)$i['state']; }

function site_mail(): string
{
    $m = json_decode((string)@file_get_contents(PUB . '/content.json'), true)['profile']['email'] ?? '';
    return is_string($m) ? $m : '';
}

function api_recommend_open(array $in): array
{
    $i = invite_by_token($in);
    $more = ['lang' => $i['lang'], 'mail' => site_mail()];
    $st = invite_state($i);
    if ($st !== 'open') throw new ApiError($st, 410, $more);
    return ['ok' => true, 'name' => $i['name'], 'consent' => CONSENT[$i['lang']]] + $more;
}

function api_recommend_send(array $in): array
{
    $i = invite_by_token($in);
    $x = [rec_line($in, 'quote', 800, true), rec_line($in, 'name', 80, true), rec_line($in, 'role', 80, false), rec_line($in, 'company', 80, false)];
    if (($in['consent'] ?? null) !== CONSENT[$i['lang']]) throw new ApiError('consent');
    ignore_user_abort(true);
    db()->exec('BEGIN IMMEDIATE');   // two sends at once: only one finds the link open
    try {
        $won = q("UPDATE invites SET state = 'used' WHERE id = ? AND state = 'open' AND expires > ?", [$i['id'], now()])->rowCount() === 1;
        if ($won) q('INSERT INTO recommendations (invite, at, quote, name, role, company, lang, consent, consent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$i['id'], now(), ...$x, $i['lang'], CONSENT[$i['lang']], now()]);
        db()->exec('COMMIT');
    } catch (Throwable $e) {
        db()->exec('ROLLBACK');
        throw $e;
    }
    if (!$won) {
        // the same text again (the answer was lost on the way): it is already here
        if (q('SELECT 1 FROM recommendations WHERE invite = ? AND quote = ? AND name = ?', [$i['id'], $x[0], $x[1]])->fetchColumn()) return ['ok' => true];
        throw new ApiError(invite_state(invite_by_token($in)), 410);
    }
    push_later('recommendation');   // after the client has the answer
    try {
        $host = preg_replace('/[^A-Za-z0-9.:-]/', '', (string)($_SERVER['HTTP_HOST'] ?? 'husanudaniel.ro'));
        $sent = notify_mail('Recomandare nouă, în așteptare: ' . $x[1], "{$x[1]} ți-a scris o recomandare. Nu apare pe site până nu o aprobi.\n\nO vezi aici: https://$host" . PATH . "\n");
        plog('recommendation', 'received ' . ($sent ? 'mailed' : 'not-mailed'), false);
    } catch (Throwable) {
        plog('recommendation', 'received not-mailed', false);
    }
    return ['ok' => true];
}

/* ---------------------------------------------------------------- Daniel's side */

function waiting_count(): int { return (int)q("SELECT COUNT(*) FROM recommendations WHERE status = 'waiting'")->fetchColumn(); }

function api_recommendations(): array
{
    $inv = q("SELECT id, name, lang, created, expires, state FROM invites WHERE state = 'open' ORDER BY id DESC LIMIT 100")->fetchAll();
    foreach ($inv as &$i) $i['state'] = invite_state($i);
    unset($i);
    return ['ok' => true, 'invites' => $inv, 'waiting' => waiting_count(),
        'items' => q("SELECT id, at, quote, name, role, company, lang, consent, consent_at, status FROM recommendations ORDER BY (status = 'waiting') DESC, id DESC LIMIT 200")->fetchAll()];
}

/* The link itself is in this answer and nowhere else: afterwards only its hash is known. */
function api_invite_new(array $in): array
{
    $name = rec_line($in, 'name', 80, false);
    $lang = ($in['lang'] ?? '') === 'en' ? 'en' : 'ro';
    $days = in_array($in['days'] ?? 0, [7, 30, 90], true) ? $in['days'] : 30;
    if ((int)q("SELECT COUNT(*) FROM invites WHERE state = 'open' AND expires > ?", [now()])->fetchColumn() >= INVITES_OPEN) throw new ApiError('too-many-links', 409);
    $t = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    q('INSERT INTO invites (token, name, lang, created, expires) VALUES (?, ?, ?, ?, ?)', [hash('sha256', $t), $name, $lang, now(), now() + $days * 86400]);
    plog('invite-new');
    return ['ok' => true, 'token' => $t, 'lang' => $lang, 'name' => $name, 'expires' => now() + $days * 86400];
}

function api_invite_revoke(array $in): array
{
    if (!q("UPDATE invites SET state = 'revoked' WHERE id = ? AND state = 'open'", [(int)($in['id'] ?? 0)])->rowCount()) throw new ApiError('not-found', 404);
    plog('invite-revoked');
    return ['ok' => true];
}

function rec_get(array $in): array
{
    $r = q('SELECT * FROM recommendations WHERE id = ?', [(int)($in['id'] ?? 0)])->fetch();
    if (!$r) throw new ApiError('not-found', 404);
    return $r;
}

/* the same text layout as the editor writes: two spaces */
function content_text(stdClass $o): string
{
    $j = json_encode($o, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_LINE_TERMINATORS | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR);
    return preg_replace_callback('/^(?: {4})+/m', fn($m) => str_repeat(' ', intdiv(strlen($m[0]), 2)), $j) . "\n";
}

function content_objects(): array
{
    $c = content_read();
    $ro = json_decode($c['ro'], false, 64, JSON_THROW_ON_ERROR);
    $en = json_decode($c['en'], false, 64, JSON_THROW_ON_ERROR);
    foreach ([$ro, $en] as $o) if (!is_array($o->testimonials ?? null)) $o->testimonials = [];
    return [$ro, $en];
}

function content_store(stdClass $ro, stdClass $en, string $user, string $note): void
{
    if (!$en->testimonials) unset($en->testimonials);
    $a = content_text($ro);
    $b = content_text($en);
    check_content($a, $b);
    content_write($a, $b, $user, $note);
}

/* Puts it on the site in both languages, as an ordinary save (history, protection from uploads). The client's words are
   never changed here; Daniel only adds the translation. */
function api_recommendation_approve(array $s, array $in): array
{
    $quote2 = rec_line($in, 'quote2', 800, false);
    $role2 = rec_line($in, 'role2', 80, false);
    content_lock();
    $r = rec_get($in);
    if ($r['status'] !== 'waiting') throw new ApiError('not-found', 404);
    [$ro, $en] = content_objects();
    $first = $r['lang'] === 'ro';
    $item = (object)['quote' => $first || $quote2 === '' ? $r['quote'] : $quote2, 'name' => $r['name'],
        'role' => $first || $role2 === '' ? $r['role'] : $role2, 'company' => $r['company'], 'photo' => ''];
    $tr = new stdClass();   // only what differs in English
    [$q, $o] = $first ? [$quote2, $role2] : [$r['quote'], $r['role']];
    if ($q !== '' && $q !== $item->quote) $tr->quote = $q;
    if ($o !== '' && $o !== $item->role) $tr->role = $o;
    while (count($en->testimonials) < count($ro->testimonials)) $en->testimonials[] = new stdClass();   // matched by position
    $ro->testimonials[] = $item;
    $en->testimonials[] = $tr;
    content_store($ro, $en, $s['user'], 'Recomandare aprobată');
    q("UPDATE recommendations SET status = 'approved', site_quote = ? WHERE id = ?", [$item->quote, $r['id']]);
    plog('recommendation', "approved {$r['id']}");
    return ['ok' => true, 'waiting' => waiting_count()];
}

/* Deletes it here and, if it was approved, from the site too. */
function api_recommendation_delete(array $s, array $in): array
{
    content_lock();
    $r = rec_get($in);
    $site = 'never';
    if ($r['status'] === 'approved') {
        [$ro, $en] = content_objects();
        $site = 'not-found';   // edited or removed since, in Conținut
        foreach ($ro->testimonials as $i => $t) {
            if (($t->quote ?? '') !== $r['site_quote'] || ($t->name ?? '') !== $r['name']) continue;
            array_splice($ro->testimonials, $i, 1);
            array_splice($en->testimonials, $i, 1);
            content_store($ro, $en, $s['user'], 'Recomandare scoasă');
            $site = 'removed';
            break;
        }
    }
    q('DELETE FROM recommendations WHERE id = ?', [$r['id']]);
    plog('recommendation', "deleted {$r['id']}");
    return ['ok' => true, 'site' => $site, 'waiting' => waiting_count()];
}
