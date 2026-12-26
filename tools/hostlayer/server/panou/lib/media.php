<?php
/* Panou – files in assets/uploads/: upload (checked by content, images re-encoded to WebP), library with usage, safe delete. */
declare(strict_types=1);
if (!defined('PANOU')) { http_response_code(404); exit; }

const UPLOAD_DIR = 'assets/uploads';
const MAX_IMAGE_IN = 20 * 1024 * 1024;   // what a phone photo can weigh before it is resized
const MAX_VIDEO = 25 * 1024 * 1024;
const MAX_PDF = 15 * 1024 * 1024;
const IMAGE_SIDE = 2000;                 // longest side after resizing
const VIDEO_HINT = 600 * 1024;           // the site's advice for demo clips

/* names: lowercase latin, digits and dashes + a random tail, so two uploads never collide */
function upload_name(string $original, string $ext): string
{
    $base = pathinfo($original, PATHINFO_FILENAME);
    $base = strtr($base, ['ă' => 'a', 'â' => 'a', 'î' => 'i', 'ș' => 's', 'ş' => 's', 'ț' => 't', 'ţ' => 't',
        'Ă' => 'a', 'Â' => 'a', 'Î' => 'i', 'Ș' => 's', 'Ş' => 's', 'Ț' => 't', 'Ţ' => 't']);
    if (function_exists('iconv')) $base = (string)@iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $base);
    $base = trim((string)preg_replace('/[^a-z0-9]+/', '-', strtolower($base)), '-');
    $base = substr($base, 0, 50) ?: 'fisier';
    return UPLOAD_DIR . '/' . trim($base, '-') . '-' . bin2hex(random_bytes(3)) . '.' . $ext;
}

/* what the bytes really are; the name and the browser's type are not trusted */
function sniff(string $bytes): string
{
    $mime = function_exists('finfo_buffer') ? (string)finfo_buffer(finfo_open(FILEINFO_MIME_TYPE), $bytes) : '';
    $head = substr($bytes, 0, 16);
    if (str_starts_with($head, "\xFF\xD8\xFF")) $magic = 'image/jpeg';
    elseif (str_starts_with($head, "\x89PNG\r\n\x1A\n")) $magic = 'image/png';
    elseif (str_starts_with($head, 'RIFF') && substr($head, 8, 4) === 'WEBP') $magic = 'image/webp';
    elseif (str_starts_with($head, 'GIF87a') || str_starts_with($head, 'GIF89a')) $magic = 'image/gif';
    elseif (substr($head, 4, 4) === 'ftyp') $magic = 'video/mp4';
    elseif (str_starts_with($head, '%PDF-')) $magic = 'application/pdf';
    else return '';
    // both must agree (fileinfo is missing on a few hosts: then the magic bytes alone decide)
    if ($mime !== '' && $mime !== $magic && !($magic === 'video/mp4' && in_array($mime, ['video/mp4', 'video/quicktime', 'video/x-m4v', 'application/mp4'], true))) return '';
    return $magic;
}

function mp4_ok(string $bytes): bool
{
    $size = unpack('N', substr($bytes, 0, 4))[1] ?? 0;
    if ($size < 16 || $size > 256) return false;
    $brands = [substr($bytes, 8, 4)];
    for ($i = 16; $i + 4 <= $size; $i += 4) $brands[] = substr($bytes, $i, 4);
    $ok = ['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'dash', 'qt  '];
    if (!array_intersect($brands, $ok)) return false;
    // a real file has a movie box (moov) somewhere; a renamed script does not
    return str_contains(substr($bytes, 0, 4 * 1024 * 1024), 'moov') || str_contains(substr($bytes, -4 * 1024 * 1024), 'moov');
}

function pdf_ok(string $bytes): bool
{
    return str_starts_with($bytes, '%PDF-') && str_contains(substr($bytes, -2048), '%%EOF');
}

/* decode with GD, turn upright, shrink, save as WebP (this also drops whatever else was inside the file) */
function to_webp(string $bytes, string $mime): array
{
    if (!function_exists('imagecreatefromstring') || !function_exists('imagewebp')) throw new ApiError('no-gd', 500);
    $info = @getimagesizefromstring($bytes);
    if (!$info || $info[0] < 1 || $info[1] < 1) throw new ApiError('bad-file', 415);
    [$w, $h] = $info;
    if ($w > 12000 || $h > 12000 || $w * $h > 50_000_000) throw new ApiError('too-large', 413);
    @ini_set('memory_limit', '512M');
    $im = @imagecreatefromstring($bytes);
    if (!$im) throw new ApiError('bad-file', 415);
    if ($mime === 'image/jpeg' && function_exists('exif_read_data')) {
        $exif = @exif_read_data('data://image/jpeg;base64,' . base64_encode(substr($bytes, 0, 256 * 1024)));
        $turn = [3 => 180, 6 => -90, 8 => 90][(int)($exif['Orientation'] ?? 1)] ?? 0;
        if ($turn) { $r = imagerotate($im, $turn, 0); if ($r) { imagedestroy($im); $im = $r; } }
    }
    $w = imagesx($im); $h = imagesy($im);
    $scale = min(1, IMAGE_SIDE / max($w, $h));
    $nw = max(1, (int)round($w * $scale)); $nh = max(1, (int)round($h * $scale));
    $out = imagecreatetruecolor($nw, $nh);
    imagealphablending($out, false); imagesavealpha($out, true);
    imagefilledrectangle($out, 0, 0, $nw, $nh, imagecolorallocatealpha($out, 0, 0, 0, 127));
    if (!imageistruecolor($im)) imagepalettetotruecolor($im);
    imagecopyresampled($out, $im, 0, 0, 0, 0, $nw, $nh, $w, $h);
    ob_start(); imagewebp($out, null, 82); $webp = (string)ob_get_clean();
    imagedestroy($im); imagedestroy($out);
    if ($webp === '') throw new ApiError('server-error', 500);
    return [$webp, $nw, $nh];
}

function commit_retry(array $changes, string $message): string
{
    try { return gh_commit($changes, $message, gh_head()); }
    catch (ApiError $e) { if ($e->why !== 'moved') throw $e; }
    return gh_commit($changes, $message, gh_head());
}

/* POST ?a=upload, body = the file itself; X-Name: original name (URL-encoded); X-Poster-For: assets/uploads/<clip>.mp4 */
function api_upload(array $s): array
{
    $len = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($len <= 0) throw new ApiError('bad-request');
    if ($len > MAX_VIDEO) throw new ApiError('too-large', 413);
    $bytes = (string)file_get_contents('php://input', false, null, 0, MAX_VIDEO + 1);
    if (strlen($bytes) !== $len) throw new ApiError('bad-request');
    $name = substr(rawurldecode((string)($_SERVER['HTTP_X_NAME'] ?? 'fisier')), 0, 200);
    $posterFor = (string)($_SERVER['HTTP_X_POSTER_FOR'] ?? '');
    $mime = sniff($bytes);
    $res = ['ok' => true, 'size' => 0];
    if (str_starts_with($mime, 'image/')) {
        if ($len > MAX_IMAGE_IN) throw new ApiError('too-large', 413);
        [$webp, $w, $h] = to_webp($bytes, $mime);
        if ($posterFor !== '') {
            // the first frame of a clip sits next to it with the same name (clip.mp4 → clip.webp), as the site expects
            if (!gh_allowed($posterFor) || !str_ends_with($posterFor, '.mp4')) throw new ApiError('path-not-allowed', 400);
            $path = substr($posterFor, 0, -4) . '.webp';
        } else $path = upload_name($name, 'webp');
        $bytes = $webp; $res += ['width' => $w, 'height' => $h, 'kind' => 'image'];
    } elseif ($mime === 'video/mp4') {
        if (!mp4_ok($bytes)) throw new ApiError('bad-file', 415);
        $path = upload_name($name, 'mp4');
        $res += ['kind' => 'video', 'heavy' => $len > VIDEO_HINT];
    } elseif ($mime === 'application/pdf') {
        if ($len > MAX_PDF) throw new ApiError('too-large', 413);
        if (!pdf_ok($bytes)) throw new ApiError('bad-file', 415);
        $path = upload_name($name, 'pdf');
        $res += ['kind' => 'pdf'];
    } else {
        plog('upload-refused', $mime === '' ? 'unknown' : $mime);
        throw new ApiError('bad-file', 415);
    }
    gh_assert($path);
    $sha = commit_retry([$path => $bytes], 'Panou: fișier nou ' . $path);
    plog('upload', $path . ' ' . strlen($bytes));
    return $res + ['path' => $path, 'size' => strlen($bytes), 'sha' => $sha];
}

/* where each upload is used in the content (both languages), as short Romanian labels */
const SECTION_NAMES = ['profile' => 'Profil', 'about' => 'Despre mine', 'stats' => 'Cifre', 'experience' => 'Experiență', 'education' => 'Educație',
    'skills' => 'Competențe', 'projects' => 'Proiecte', 'approach' => 'Cum abordez o problemă', 'testimonials' => 'Recomandări',
    'social' => 'Rețele sociale', 'footer' => 'Subsol', 'analytics' => 'Statistici'];

function media_usage(array $ro, array $en): array
{
    $used = [];
    $walk = function ($v, array $trail, string $lang) use (&$walk, &$used, $ro) {
        if (is_array($v)) { foreach ($v as $k => $x) $walk($x, array_merge($trail, [$k]), $lang); return; }
        if (!is_string($v)) return;
        $p = ltrim(explode('?', trim($v))[0], '/');
        if (!str_starts_with($p, UPLOAD_DIR . '/')) return;
        $sec = (string)($trail[0] ?? '');
        $label = SECTION_NAMES[$sec] ?? $sec;
        if (isset($trail[1]) && is_int($trail[1]) && is_array($ro[$sec][$trail[1]] ?? null)) {
            $it = $ro[$sec][$trail[1]];
            $label .= ' · ' . (string)($it['title'] ?? $it['name'] ?? $it['role'] ?? $it['label'] ?? ('#' . ($trail[1] + 1)));
        }
        $field = (string)($trail[isset($trail[1]) && is_int($trail[1]) ? 2 : 1] ?? '');
        $names = ['photo' => 'poză', 'image' => 'copertă', 'gallery' => 'galerie', 'demo' => 'clip demo', 'logo' => 'logo', 'cvFile' => 'CV'];
        if (isset($names[$field])) $label .= ' (' . $names[$field] . ')';
        if ($lang === 'en') $label .= ' – EN';
        $used[$p][$label] = true;
        if (str_ends_with($p, '.mp4')) $used[substr($p, 0, -4) . '.webp']['primul cadru al clipului: ' . $label] = true;
    };
    $walk($ro, [], 'ro');
    $walk($en, [], 'en');
    return array_map('array_keys', $used);
}

function content_at_head(string $head): array
{
    [$ro] = gh_file('content.json', $head);
    [$en] = gh_file('content.en.json', $head);
    return [json_decode((string)$ro, true) ?: [], json_decode((string)$en, true) ?: []];
}

function api_media(): array
{
    $head = gh_head();
    [$st, $j] = gh('GET', '/contents/' . UPLOAD_DIR . '?ref=' . $head);
    $files = [];
    if ($st === 200 && is_array($j)) {
        foreach ($j as $f) {
            $p = (string)($f['path'] ?? '');
            if (($f['type'] ?? '') !== 'file' || !gh_allowed($p)) continue;
            $files[] = ['path' => $p, 'size' => (int)($f['size'] ?? 0), 'live' => is_file(PUB . '/' . $p)];
        }
    } elseif ($st !== 404) gh_ok([$st, $j], 'contents');
    [$ro, $en] = content_at_head($head);
    $used = media_usage($ro, $en);
    foreach ($files as &$f) $f['used'] = $used[$f['path']] ?? [];
    unset($f);
    // newest first: the random tail says nothing, so sort by name within kind would be odd; keep GitHub's order reversed
    return ['ok' => true, 'files' => array_reverse($files)];
}

function api_media_delete(array $s, array $in): array
{
    $path = (string)($in['path'] ?? '');
    if (!str_starts_with($path, UPLOAD_DIR . '/')) throw new ApiError('path-not-allowed', 400);
    gh_assert($path);
    $head = gh_head();
    [$bytes] = gh_file($path, $head);
    if ($bytes === null) throw new ApiError('not-found', 404);
    [$ro, $en] = content_at_head($head);
    $used = media_usage($ro, $en)[$path] ?? [];
    if ($used) throw new ApiError('in-use', 409, ['used' => $used]);
    $sha = gh_commit([$path => null], 'Panou: șters ' . $path, $head);
    plog('delete', $path);
    return ['ok' => true, 'sha' => $sha];
}

/* GET ?a=file&path=… – an upload for the panel's thumbnails, also before it reaches the site */
function api_file(): never
{
    $path = (string)($_GET['path'] ?? '');
    if (!str_starts_with($path, UPLOAD_DIR . '/') || !gh_allowed($path)) throw new ApiError('path-not-allowed', 400);
    $types = ['webp' => 'image/webp', 'jpg' => 'image/jpeg', 'png' => 'image/png', 'mp4' => 'video/mp4', 'pdf' => 'application/pdf'];
    $type = $types[pathinfo($path, PATHINFO_EXTENSION)];
    $local = PUB . '/' . $path;
    if (is_file($local)) $bytes = (string)file_get_contents($local);
    else { [$bytes] = gh_file($path, gh_head()); if ($bytes === null) throw new ApiError('not-found', 404); }
    header('Content-Type: ' . $type);
    header('X-Content-Type-Options: nosniff');
    header('Content-Disposition: inline; filename="' . basename($path) . '"');
    header('Cache-Control: private, max-age=300');
    header('Content-Length: ' . strlen($bytes));
    echo $bytes;
    exit;
}
