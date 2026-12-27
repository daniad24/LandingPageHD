<?php
/* Panou: the site's contact form. Anyone can call it without signing in, so everything has a limit.
   A message is saved in private/panou.sqlite first, then announced by e-mail; if the e-mail fails the message is still here.
   Nothing deletes messages by itself. The visitor's IP is kept only for the limits, one day, and never next to the message. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

const MSG_MAX = 3000;            // characters in one message
const MSG_STORED = 2000;         // messages kept at most (about 25 MB in the worst case); then the form says it cannot take more
const FORM_LIMITS = [            // accepted messages: [in 10 minutes, in a day]
    'all' => [20, 60],           // everybody together: works even if the CDN hides who is who
    'ip' => [6, 30],             // one address: loose, it may be the CDN's
    'who' => [3, 6],             // one e-mail address
];

function form_text(array $in, string $k, int $max): string
{
    $v = $in[$k] ?? '';
    if (!is_string($v) || !mb_check_encoding($v, 'UTF-8')) throw new ApiError('invalid');
    $v = str_replace(["\r\n", "\r"], "\n", $v);
    $v = trim((string)preg_replace('/[\x00-\x09\x0B-\x1F\x7F\x{202A}-\x{202E}\x{2066}-\x{2069}]/u', ' ', $v));   // no control or text-direction tricks
    if ($k !== 'message') $v = trim((string)preg_replace('/[\n\x{2028}\x{2029}]+/u', ' ', $v));
    if ($v === '' || mb_strlen($v) > $max) throw new ApiError('invalid');
    return $v;
}

/* Refusals are noted at most once in 10 minutes, so a flood cannot push the sign-ins out of the log. No IP, no content. */
function form_refused(string $why): never
{
    if ((int)kv_get('form_refused_at', '0') < now() - 600) {
        kv_set('form_refused_at', (string)now());
        plog('form-refused', $why, false);
    }
    throw new ApiError($why, $why === 'full' ? 507 : 429);
}

/* POST ?a=contact (public) */
function api_contact(array $in): array
{
    if (is_string($in['_honey'] ?? '') && trim($in['_honey'] ?? '') !== '') return ['ok' => true];   // only a bot fills the hidden field
    $name = form_text($in, 'name', 80);
    $email = form_text($in, 'email', 120);
    $msg = form_text($in, 'message', MSG_MAX);
    $lang = ($in['lang'] ?? '') === 'en' ? 'en' : 'ro';
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || preg_match('/[\s,;<>"()]/', $email)) throw new ApiError('invalid');
    if (!is_int($in['t'] ?? null) || $in['t'] < 1500) throw new ApiError('fast', 429);

    ignore_user_abort(true);
    $keys = ['ip' => hash('sha256', 'ip' . client_ip()), 'who' => hash('sha256', 'who' . mb_strtolower($email))];
    $refused = '';
    db()->exec('BEGIN IMMEDIATE');   // counting and saving in one step: parallel requests cannot pass the limits together
    try {
        q('DELETE FROM form_hits WHERE at < ?', [now() - 86400]);
        $same = q('SELECT COUNT(*) FROM messages WHERE at > ? AND email = ? AND body = ?', [now() - 86400, $email, $msg])->fetchColumn();
        if ($same) { db()->exec('COMMIT'); return ['ok' => true]; }   // pressed twice: it is already here
        foreach (FORM_LIMITS as $k => [$short, $day]) {
            [$sql, $args] = $k === 'all' ? ['1 = 1', []] : ["$k = ?", [$keys[$k]]];
            $n = q("SELECT COUNT(*) AS d, COALESCE(SUM(at > ?), 0) AS s FROM form_hits WHERE $sql", [now() - 600, ...$args])->fetch();
            if ($n['s'] >= $short || $n['d'] >= $day) { $refused = 'rate'; break; }
        }
        if ($refused === '' && (int)q('SELECT COUNT(*) FROM messages')->fetchColumn() >= MSG_STORED) $refused = 'full';
        if ($refused === '') {
            q('INSERT INTO form_hits (at, ip, who) VALUES (?, ?, ?)', [now(), $keys['ip'], $keys['who']]);
            q('INSERT INTO messages (at, name, email, body, lang) VALUES (?, ?, ?, ?, ?)', [now(), $name, $email, $msg, $lang]);
            $id = (int)db()->lastInsertId();
        }
        db()->exec('COMMIT');
    } catch (Throwable $e) {
        db()->exec('ROLLBACK');
        throw $e;
    }
    if ($refused !== '') form_refused($refused);

    push_later('message');   // after the visitor has the answer
    // from here on the message is safe: whatever happens to the e-mail, the visitor hears that it arrived
    try {
        $host = preg_replace('/[^A-Za-z0-9.:-]/', '', (string)($_SERVER['HTTP_HOST'] ?? 'husanudaniel.ro'));
        $sent = notify_mail('Mesaj nou de pe husanudaniel.ro: ' . $name,
            "Nume: $name\nEmail: $email\nLimba paginii: " . ($lang === 'en' ? 'engleză' : 'română') . "\n\n$msg\n\n--\nToate mesajele: https://$host" . PATH . "\n", $email);
        if ($sent) q('UPDATE messages SET mailed = 1 WHERE id = ?', [$id]);
        plog('form', "message $id " . ($sent ? 'mailed' : 'not-mailed'), false);
    } catch (Throwable) {
        plog('form', "message $id not-mailed", false);
    }
    return ['ok' => true];
}

function unread_count(): int { return (int)q("SELECT COUNT(*) FROM messages WHERE status = 'new'")->fetchColumn(); }

function api_messages(array $in): array
{
    $box = ($in['box'] ?? '') === 'archive' ? 'archive' : 'inbox';
    $page = max(0, min(1000, (int)($in['page'] ?? 0)));
    $rows = q('SELECT id, at, name, email, body, lang, status, mailed FROM messages WHERE status ' . ($box === 'archive' ? '=' : '!=')
        . " 'archived' ORDER BY id DESC LIMIT 51 OFFSET " . $page * 50)->fetchAll();
    return ['ok' => true, 'messages' => array_slice($rows, 0, 50), 'more' => count($rows) > 50, 'unread' => unread_count()];
}

function api_message_set(array $in): array
{
    $status = $in['status'] ?? '';
    if (!in_array($status, ['new', 'read', 'archived'], true)) throw new ApiError('bad-request');
    if (!q('UPDATE messages SET status = ? WHERE id = ?', [$status, (int)($in['id'] ?? 0)])->rowCount()) throw new ApiError('not-found', 404);
    return ['ok' => true, 'unread' => unread_count()];
}

function api_message_delete(array $in): array
{
    $id = (int)($in['id'] ?? 0);
    if (!q('DELETE FROM messages WHERE id = ?', [$id])->rowCount()) throw new ApiError('not-found', 404);
    plog('message-deleted', (string)$id);
    return ['ok' => true, 'unread' => unread_count()];
}
