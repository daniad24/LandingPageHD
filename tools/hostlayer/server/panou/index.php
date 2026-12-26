<?php
/*
 * Panou: the admin of husanudaniel.ro, on the server (husanudaniel/public/panou/). Installed by hand, never by an upload.
 * Secrets, accounts, sessions and messages: husanudaniel/private/ (panou.json from tools/hostlayer/panou-setup.py, panou.sqlite).
 * GET /panou/ = the page; POST /panou/?a=<action> = JSON API (session cookie + X-CSRF on everything that is not login).
 */
declare(strict_types=1);
define('PANOU', 1);
define('PUB', dirname(__DIR__));
define('PRIV', dirname(PUB) . '/private');
require __DIR__ . '/lib/core.php';
require __DIR__ . '/lib/auth.php';
require __DIR__ . '/lib/github.php';
require __DIR__ . '/lib/content.php';
require __DIR__ . '/lib/media.php';
require __DIR__ . '/lib/messages.php';
require __DIR__ . '/lib/dash.php';

security_headers();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$a = is_string($_GET['a'] ?? null) ? $_GET['a'] : '';

if (!is_https()) {
    if ($method === 'GET' && $a === '') { header('Location: https://' . preg_replace('/[^A-Za-z0-9.:-]/', '', (string)($_SERVER['HTTP_HOST'] ?? '')) . PATH, true, 301); exit; }
    out(['ok' => false, 'code' => 'https-required'], 403);
}

if ($a === 'file' && $method === 'GET') {   // a thumbnail for the panel (session needed, read-only)
    try {
        if (!configured()) throw new ApiError('not-configured', 503);
        $s = require_user();
        api_file();
    } catch (ApiError $e) { out(['ok' => false, 'code' => $e->why], $e->status); }
    catch (Throwable $e) { plog('error', get_class($e) . ' ' . basename($e->getFile()) . ':' . $e->getLine()); out(['ok' => false, 'code' => 'server-error'], 500); }
}
if ($a === '') {
    if ($method !== 'GET' && $method !== 'HEAD') out(['ok' => false, 'code' => 'method'], 405);
    header('Content-Type: text/html; charset=utf-8');
    readfile(__DIR__ . '/shell.html');
    exit;
}
if ($method !== 'POST') out(['ok' => false, 'code' => 'method'], 405);

try {
    if (!class_exists('PDO') || !in_array('sqlite', PDO::getAvailableDrivers(), true)) throw new ApiError('no-sqlite', 500);
    if (!configured()) throw new ApiError('not-configured', 503);
    sync_users();
    switch ($a) {
        case 'contact':   // the site's contact form: public, no session
            out(api_contact());
        case 'login':
            out(api_login(body_json(8192)));
        case 'login-code':
            out(api_login_code(body_json(8192)));
        case 'logout':
            same_origin();
            end_session();
            out(['ok' => true]);
        case 'me':   // asked by every page load: "not logged in" is a normal answer, not an error
            same_origin();
            try { out(me(require_user())); }
            catch (ApiError $e) { if ($e->why === 'login') out(['ok' => false, 'code' => 'login']); throw $e; }
    }
    $s = require_user();
    require_csrf($s);
    $in = $a === 'upload' ? [] : body_json();
    $res = match ($a) {
        'account' => api_account($s),
        'password' => api_password($s, $in),
        'totp-begin' => api_totp_begin($s),
        'totp-enable' => api_totp_enable($s, $in),
        'totp-disable' => api_totp_disable($s, $in),
        'recovery-new' => api_recovery_new($s, $in),
        'device-revoke' => api_device_revoke($s, $in),
        'logout-others' => api_logout_others($s),
        'content' => api_content_get(),
        'save' => api_content_save($s, $in),
        'status' => api_status($in),
        'history' => api_history(),
        'restore' => api_restore($s, $in),
        'upload' => api_upload($s),
        'media' => api_media(),
        'media-delete' => api_media_delete($s, $in),
        'messages' => api_messages($in),
        'message-set' => api_message_set($in),
        'message-delete' => api_message_delete($in),
        'dash' => api_dash(),
        default => throw new ApiError('not-found', 404),
    };
    out($res);
} catch (ApiError $e) {
    out(['ok' => false, 'code' => $e->why] + $e->extra + ($a === 'contact' ? ['panou' => true] : []), $e->status);
} catch (Throwable $e) {
    plog('error', get_class($e) . ' ' . basename($e->getFile()) . ':' . $e->getLine());
    out(['ok' => false, 'code' => 'server-error'], 500);
}
