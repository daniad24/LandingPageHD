<?php
/*
 * Panou: the admin of husanudaniel.ro, on the server (husanudaniel/public/panou/). Installed by hand, never by an upload.
 * Secrets, account, sessions, passkeys: husanudaniel/private/ (panou.json from tools/hostlayer/panou-setup.py, panou.sqlite).
 * GET /panou/ = the page; POST /panou/?a=<action> = JSON API (session cookie + X-CSRF on everything after sign-in).
 */
declare(strict_types=1);
define('PANOU', 1);
define('PUB', dirname(__DIR__));
define('PRIV', dirname(PUB) . '/private');
require __DIR__ . '/lib/core.php';
require __DIR__ . '/lib/auth.php';
require __DIR__ . '/lib/passkey.php';
require __DIR__ . '/lib/content.php';
require __DIR__ . '/lib/media.php';
require __DIR__ . '/lib/backup.php';
require __DIR__ . '/lib/messages.php';
require __DIR__ . '/lib/dash.php';
require __DIR__ . '/lib/recommend.php';
require __DIR__ . '/lib/push.php';

security_headers();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$a = is_string($_GET['a'] ?? null) ? $_GET['a'] : '';

if (!is_https()) {
    if ($method === 'GET' && $a === '') { header('Location: https://' . preg_replace('/[^A-Za-z0-9.:-]/', '', (string)($_SERVER['HTTP_HOST'] ?? '')) . PATH, true, 301); exit; }
    out(['ok' => false, 'code' => 'https-required'], 403);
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
    switch ($a) {   // before sign-in
        case 'contact':   // the site's form: public, limited in lib/messages.php
            same_origin();
            out(api_contact(body_json(24 * 1024)));
        case 'recommend-open':   // a client with a personal link (lib/recommend.php)
            same_origin();
            out(api_recommend_open(body_json(2048)));
        case 'recommend-send':
            same_origin();
            out(api_recommend_send(body_json(24 * 1024)));
        case 'me': out(api_me());
        case 'login': out(api_login(body_json(8192)));
        case 'login-code': out(api_login_code(body_json(8192)));
        case 'passkey-login-begin': out(api_passkey_login_begin());
        case 'passkey-login': out(api_passkey_login(body_json(32768)));
        case 'logout':
            same_origin();
            // not when the panel closes itself after 30 minutes: notifications are for exactly that time
            if ((session_row()['stage'] ?? '') === 'ok' && empty(body_json(1024)['idle'])) push_forget_browser();
            forget_this_device();   // "Ieși" means out: the next visit asks again, even on a remembered device
            end_session();
            out(['ok' => true]);
    }
    $s = require_user();
    require_csrf($s);
    if ($a === 'upload') out(api_upload($s));   // the body is the file itself
    $in = body_json($a === 'content-save' ? 4 * 1024 * 1024 : 65536);
    $res = match ($a) {
        'account' => api_account($s),
        'reauth-password' => api_reauth_password($s, $in),
        'reauth-passkey-begin' => api_passkey_reauth_begin($s),
        'reauth-passkey' => api_passkey_reauth($s, $in),
        'passkey-add-begin' => api_passkey_add_begin($s),
        'passkey-add' => api_passkey_add($s, $in),
        'passkey-rename' => api_passkey_rename($s, $in),
        'passkey-remove' => api_passkey_remove($s, $in),
        'password' => api_password($s, $in),
        'totp-begin' => api_totp_begin($s),
        'totp-enable' => api_totp_enable($s, $in),
        'totp-disable' => api_totp_disable($s),
        'recovery-new' => api_recovery_new($s),
        'device-revoke' => api_device_revoke($s, $in),
        'logout-all' => api_logout_all($s),
        'token-set' => api_token_set($s, $in),
        'content' => api_content_get(),
        'content-save' => api_content_save($s, $in),
        'history' => api_history(),
        'restore' => api_restore($s, $in),
        'media' => api_media(),
        'media-delete' => api_media_delete($s, $in),
        'messages' => api_messages($in),
        'message-set' => api_message_set($in),
        'message-delete' => api_message_delete($in),
        'recommendations' => api_recommendations(),
        'invite-new' => api_invite_new($in),
        'invite-revoke' => api_invite_revoke($in),
        'recommendation-approve' => api_recommendation_approve($s, $in),
        'recommendation-delete' => api_recommendation_delete($s, $in),
        'push-state' => api_push_state($s, $in),
        'push-on' => api_push_on($s, $in),
        'push-off' => api_push_off($s, $in),
        'push-test' => api_push_test($s, $in),
        'dash' => api_dash(),
        'visits' => api_visits(),
        'backup' => api_backup($s),
        default => throw new ApiError('not-found', 404),
    };
    out($res);
} catch (ApiError $e) {
    out(['ok' => false, 'code' => $e->why] + $e->extra, $e->status);
} catch (Throwable $e) {
    plog('error', get_class($e) . ' ' . basename($e->getFile()) . ':' . $e->getLine());
    out(['ok' => false, 'code' => 'server-error'], 500);
}
