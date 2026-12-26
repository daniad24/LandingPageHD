<?php
/* Panou – the site's contact form on the server: stored for the Messages page, sent by e-mail. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

const MAIL_FROM = 'no-reply@husanudaniel.ro';   // fixed: nothing from the visitor ever goes into a header but a checked Reply-To
const FORM_PER_IP_10MIN = 3;
const FORM_PER_IP_DAY = 10;
const FORM_PER_DAY = 60;

function one_line(string $s, int $max): string
{
    $s = (string)preg_replace('/[\x00-\x1F\x7F\x{2028}\x{2029}]+/u', ' ', $s);
    return mb_substr(trim($s), 0, $max);
}

function site_mail_to(): string
{
    $c = json_decode((string)@file_get_contents(PUB . '/content.json'), true);
    $p = is_array($c['profile'] ?? null) ? $c['profile'] : [];
    foreach ([(string)($p['formEmail'] ?? ''), (string)($p['email'] ?? '')] as $e) {
        $e = trim($e);
        if ($e !== '' && filter_var($e, FILTER_VALIDATE_EMAIL) && !preg_match('/[\r\n,;]/', $e)) return $e;
    }
    return '';
}

/* POST ?a=contact (public): answers always carry panou:true, so the site knows the server form exists */
function api_contact(): array
{
    same_origin();
    $in = body_json(16 * 1024);
    $ip = client_ip();
    $now = now();
    // a bot filled the hidden field or sent the form faster than a person could: say "sent", keep nothing
    if (trim((string)($in['_honey'] ?? '')) !== '' || (isset($in['t']) && (int)$in['t'] < 2500)) {
        plog('form-spam', isset($in['t']) && (int)$in['t'] < 2500 ? 'fast' : 'honeypot');
        return ['ok' => true, 'panou' => true];
    }
    $name = one_line((string)($in['name'] ?? ''), 80);
    $email = one_line((string)($in['email'] ?? ''), 120);
    $msg = trim(str_replace("\r\n", "\n", (string)($in['message'] ?? '')));
    $msg = (string)preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', '', $msg);
    $lang = ($in['lang'] ?? '') === 'en' ? 'en' : 'ro';
    if ($name === '' || $msg === '' || mb_strlen($msg) > 3000 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        throw new ApiError('invalid', 400, ['panou' => true]);
    }
    q('DELETE FROM form_hits WHERE at < ?', [$now - 86400]);
    $ipDay = (int)q('SELECT COUNT(*) FROM form_hits WHERE ip = ?', [$ip])->fetchColumn();
    $ip10 = (int)q('SELECT COUNT(*) FROM form_hits WHERE ip = ? AND at > ?', [$ip, $now - 600])->fetchColumn();
    $all = (int)q('SELECT COUNT(*) FROM form_hits')->fetchColumn();
    if ($ip10 >= FORM_PER_IP_10MIN || $ipDay >= FORM_PER_IP_DAY || $all >= FORM_PER_DAY) {
        plog('form-rate', $all >= FORM_PER_DAY ? 'all' : 'ip');
        throw new ApiError('rate', 429, ['panou' => true]);
    }
    q('INSERT INTO form_hits (ip, at) VALUES (?, ?)', [$ip, $now]);
    q('INSERT INTO messages (at, name, email, body, lang, ip) VALUES (?, ?, ?, ?, ?, ?)', [$now, $name, $email, $msg, $lang, $ip]);
    $id = (int)db()->lastInsertId();
    $to = site_mail_to();
    $sent = false;
    if ($to !== '' && function_exists('mail')) {
        $subject = '=?UTF-8?B?' . base64_encode('Mesaj nou de pe husanudaniel.ro – ' . $name) . '?=';
        $headers = "From: husanudaniel.ro <" . MAIL_FROM . ">\r\nReply-To: " . $email . "\r\nMIME-Version: 1.0\r\n"
            . "Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\nX-Mailer: husanudaniel-panou";
        $body = "Nume: $name\nEmail: $email\nLimba paginii: " . strtoupper($lang) . "\n\n$msg\n\n–\nToate mesajele: https://husanudaniel.ro/panou/\n";
        $sent = @mail($to, $subject, $body, $headers, '-f' . MAIL_FROM);
        if ($sent) q('UPDATE messages SET mailed = 1 WHERE id = ?', [$id]);
    }
    plog('form', 'message ' . $id . ($sent ? ' mailed' : ' not-mailed'));
    return ['ok' => true, 'panou' => true];
}

function unread_count(): int
{
    return (int)q("SELECT COUNT(*) FROM messages WHERE status = 'new'")->fetchColumn();
}

function api_messages(array $in): array
{
    $box = ($in['box'] ?? 'inbox') === 'archive' ? 'archive' : 'inbox';
    $rows = q($box === 'archive'
        ? "SELECT id, at, name, email, body, lang, status, mailed FROM messages WHERE status = 'archived' ORDER BY at DESC LIMIT 300"
        : "SELECT id, at, name, email, body, lang, status, mailed FROM messages WHERE status != 'archived' ORDER BY (status = 'new') DESC, at DESC LIMIT 300")->fetchAll();
    foreach ($rows as &$r) { $r['id'] = (int)$r['id']; $r['at'] = (int)$r['at']; $r['mailed'] = (bool)$r['mailed']; }
    unset($r);
    return ['ok' => true, 'box' => $box, 'messages' => $rows, 'unread' => unread_count(),
        'archived' => (int)q("SELECT COUNT(*) FROM messages WHERE status = 'archived'")->fetchColumn()];
}

function api_message_set(array $in): array
{
    $status = (string)($in['status'] ?? '');
    if (!in_array($status, ['new', 'read', 'archived'], true)) throw new ApiError('bad-request');
    $n = q('UPDATE messages SET status = ? WHERE id = ?', [$status, (int)($in['id'] ?? 0)])->rowCount();
    if (!$n) throw new ApiError('not-found', 404);
    return ['ok' => true, 'unread' => unread_count()];
}

function api_message_delete(array $in): array
{
    $n = q('DELETE FROM messages WHERE id = ?', [(int)($in['id'] ?? 0)])->rowCount();
    if (!$n) throw new ApiError('not-found', 404);
    plog('message-delete', (string)(int)$in['id']);
    return ['ok' => true, 'unread' => unread_count()];
}
