<?php
/* Panou: one zip with everything Daniel wrote or uploaded. Built from a fixed list, so no password, key, token or log can get in. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

function api_backup(array $s): never
{
    require_recent($s);
    if (!class_exists('ZipArchive')) throw new ApiError('no-zip', 500);
    content_lock();
    foreach (glob(PRIV . '/.backup-*') ?: [] as $f) if (filemtime($f) < now() - 3600) @unlink($f);
    $tmp = PRIV . '/.backup-' . bin2hex(random_bytes(6));
    $z = new ZipArchive();
    if ($z->open($tmp, ZipArchive::CREATE | ZipArchive::EXCL) !== true) throw new ApiError('write-failed', 500);
    register_shutdown_function(fn() => @unlink($tmp));
    $c = content_read();
    $z->addFromString('content.json', $c['ro']);
    $z->addFromString('content.en.json', $c['en']);
    foreach (['assets/uploads' => PUB . '/' . UPLOAD_DIR, 'fisiere-sterse' => PRIV . '/trash'] as $to => $dir) {
        foreach (glob("$dir/*") ?: [] as $f) {
            if (!is_file($f) || !upload_path_ok(UPLOAD_DIR . '/' . basename($f))) continue;
            $z->addFile($f, "$to/" . basename($f));
            $z->setCompressionName("$to/" . basename($f), ZipArchive::CM_STORE);
        }
    }
    foreach (q('SELECT id, at, version, note, ro, en FROM versions ORDER BY id') as $v) {
        $d = sprintf('istoric/%s-%04d', gmdate('Y-m-d-His', (int)$v['at']), $v['id']);
        $z->addFromString("$d/content.json", (string)gzdecode((string)$v['ro']));
        $z->addFromString("$d/content.en.json", (string)gzdecode((string)$v['en']));
        $z->addFromString("$d/nota.txt", $v['note'] . "\n");
    }
    $z->addFromString('mesaje.json', json_encode(array_map(fn($m) => ['data' => gmdate('Y-m-d\TH:i:s\Z', (int)$m['at'])] + array_diff_key($m, ['at' => 1]),
        q('SELECT at, name, email, body, lang, status FROM messages ORDER BY id')->fetchAll()), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT));
    $z->addFromString('recomandari.json', json_encode(array_map(fn($r) => ['data' => gmdate('Y-m-d\TH:i:s\Z', (int)$r['at']), 'acord_la' => gmdate('Y-m-d\TH:i:s\Z', (int)$r['consent_at'])]
        + array_diff_key($r, ['at' => 1, 'consent_at' => 1]), q('SELECT at, consent_at, consent AS acord, quote, name, role, company, lang, status FROM recommendations ORDER BY id')->fetchAll()),
        JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT));
    if (!$z->close()) throw new ApiError('write-failed', 500);
    plog('backup-downloaded');
    header('Content-Type: application/zip');
    header('Content-Disposition: attachment; filename="husanudaniel-copie-' . gmdate('Y-m-d') . '.zip"');
    header('Content-Length: ' . filesize($tmp));
    readfile($tmp);
    exit;
}
