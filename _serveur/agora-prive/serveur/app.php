<?php
/* Agora — serveur de connexion de l'espace rédaction.
 *
 *  - Mot de passe + code à 6 chiffres envoyé par e-mail sur tout nouvel appareil (puis tous les 30 jours).
 *  - Les clés GitHub restent ici : le navigateur ne les voit jamais.
 *  - Chaque action est autorisée selon le rôle, et consignée dans un journal.
 *  - Seul le site agora-media.fr peut l'appeler (contrôle d'origine + en-tête + cookies stricts).
 */
declare(strict_types=1);

const DEPOT = 'ethan-ryckebusch/agora-media';
const CODE_DUREE = 600;            // 10 minutes
const CODE_ESSAIS = 5;
const SESSION_MAX = 43200;         // 12 heures
const SESSION_INACTIVE = 7200;     // 2 heures
const APPAREIL_DUREE = 2592000;    // 30 jours
const ROLES = ['redacteur', 'chef', 'admin'];

final class Refus extends Exception {
    public function __construct(string $m, public int $statut = 400) { parent::__construct($m); }
}

$prive = dirname(__DIR__);
$config = require $prive . '/config.php';
$dev = !empty($config['dev']);
ini_set('display_errors', '0');
date_default_timezone_set('UTC');

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex');
header('Referrer-Policy: no-referrer');
header_remove('X-Powered-By');

set_exception_handler(function (Throwable $e) {
    if ($e instanceof Refus) repondre(['erreur' => $e->getMessage()], $e->statut);
    error_log('agora: ' . $e->getMessage() . ' @' . basename($e->getFile()) . ':' . $e->getLine());
    repondre(['erreur' => 'Le serveur a rencontré un problème. Réessaie dans un instant.'], 500);
});

function repondre(array $d, int $statut = 200): never {
    http_response_code($statut);
    echo json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

/* ------------------------------------------------------------ compteur de vues des articles
 * Une page chargée = une vue. Ni cookie, ni adresse IP, ni donnée personnelle.
 * Chaque chargement porte un numéro tiré au hasard : s'il est envoyé plusieurs fois (nouvel essai
 * après une coupure), il n'est compté qu'une fois. La réponse n'est positive que si la vue est écrite.
 * POST : envoi normal. GET : image de secours, quand JavaScript est coupé ou l'envoi impossible. */
$vuePost = $_SERVER['REQUEST_METHOD'] === 'POST';
if (str_ends_with((string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH), '/api/vue') && ($vuePost || $_SERVER['REQUEST_METHOD'] === 'GET')) {
    $source = $vuePost ? ($_SERVER['HTTP_ORIGIN'] ?? '') : ($_SERVER['HTTP_REFERER'] ?? '');
    $admis = $vuePost ? hash_equals($config['origine'], $source) : ($source === '' || str_starts_with($source . '/', $config['origine'] . '/'));
    if (!$admis) repondre(['erreur' => 'Accès refusé.'], 403);
    if ($vuePost) header('Access-Control-Allow-Origin: ' . $config['origine']);
    if ($vuePost) [$slug, $numero] = explode('|', trim((string) file_get_contents('php://input', false, null, 0, 700)), 2) + [1 => ''];
    else [$slug, $numero] = [is_string($_GET['a'] ?? null) ? $_GET['a'] : '', is_string($_GET['i'] ?? null) ? $_GET['i'] : ''];
    if (class_exists('Normalizer')) $slug = (string) Normalizer::normalize($slug, Normalizer::FORM_C);   // le navigateur l'a déjà normalisé
    if (!preg_match('~^[a-z0-9]{16,40}$~D', $numero)) $numero = bin2hex(random_bytes(12));
    $etat = 'ignoree';
    $robot = preg_match('~bot\b|crawl|spider|slurp|headless|lighthouse|python|curl|wget~i', $_SERVER['HTTP_USER_AGENT'] ?? '');
    // au-delà de 40 Mo (envois malveillants en masse), on cesse de compter : la place reste à la connexion des rédacteurs
    $plein = (int) @filesize($prive . '/base.sqlite') > ($config['vues_max'] ?? 40_000_000);
    if ($plein) $etat = 'base-pleine';
    if (!$robot && !$plein && preg_match('~^[\p{L}\p{N}-]{1,140}$~uD', $slug)) {
        $base = new PDO('sqlite:' . $prive . '/base.sqlite', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 8]);
        $base->exec('CREATE TABLE IF NOT EXISTS vues (slug TEXT NOT NULL, jour TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (slug, jour))');
        $base->exec('CREATE TABLE IF NOT EXISTS vus (h TEXT PRIMARY KEY, quand INTEGER NOT NULL)');
        $base->exec('BEGIN IMMEDIATE');   // tout est écrit, ou rien : en cas d'erreur, le navigateur réessaie
        $deja = $base->prepare('INSERT OR IGNORE INTO vus VALUES (?, ?)');
        $deja->execute([$numero, time()]);
        $etat = 'deja-comptee';
        if ($deja->rowCount() === 1) {
            $base->prepare('INSERT INTO vues VALUES (?, ?, 1) ON CONFLICT (slug, jour) DO UPDATE SET n = n + 1')->execute([$slug, gmdate('Y-m-d')]);
            $base->prepare('DELETE FROM vus WHERE quand < ?')->execute([time() - 86400]);
            $etat = 'comptee';
        }
        $base->exec('COMMIT');
    }
    header('X-Agora-Vue: ' . $etat);
    if ($vuePost) { http_response_code(204); exit; }
    header('Content-Type: image/gif');
    echo base64_decode('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7');
    exit;
}

/* ------------------------------------------------------------ qui appelle ? */
header('Vary: Origin');
$origine = $_SERVER['HTTP_ORIGIN'] ?? '';
if (!hash_equals($config['origine'], $origine)) repondre(['erreur' => 'Accès refusé.'], 403);
header('Access-Control-Allow-Origin: ' . $config['origine']);
header('Access-Control-Allow-Credentials: true');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    header('Access-Control-Allow-Methods: POST');
    header('Access-Control-Allow-Headers: content-type, x-agora');
    header('Access-Control-Max-Age: 600');
    http_response_code(204);
    exit;
}
if (!$dev && ($_SERVER['HTTPS'] ?? '') !== 'on' && ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') !== 'https') repondre(['erreur' => 'Connexion non sécurisée.'], 403);
if ($_SERVER['REQUEST_METHOD'] !== 'POST' || ($_SERVER['HTTP_X_AGORA'] ?? '') !== '1'
    || !str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')) repondre(['erreur' => 'Requête invalide.'], 400);
if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 24_000_000) repondre(['erreur' => 'Envoi trop volumineux.'], 413);

$action = trim(substr((string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH), strlen('/api')), '/');
$entree = json_decode((string) file_get_contents('php://input'), true);
if (!is_array($entree)) repondre(['erreur' => 'Requête invalide.'], 400);

/* ------------------------------------------------------------ base de données */
$premiere = !file_exists($prive . '/base.sqlite');
umask(0077);
$db = new PDO('sqlite:' . $prive . '/base.sqlite', null, null, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_TIMEOUT => 8]);
if ($premiere || sql("SELECT name FROM sqlite_master WHERE name='journal'")->fetch() === false) {
    $db->exec('CREATE TABLE IF NOT EXISTS comptes (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, nom TEXT NOT NULL, role TEXT NOT NULL, auteur TEXT, mdp TEXT, cree INTEGER NOT NULL, vu INTEGER);
        CREATE TABLE IF NOT EXISTS sessions (h TEXT PRIMARY KEY, compte TEXT NOT NULL, cree INTEGER NOT NULL, vu INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS appareils (h TEXT PRIMARY KEY, compte TEXT NOT NULL, expire INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS defis (id TEXT PRIMARY KEY, type TEXT NOT NULL, compte TEXT NOT NULL, email TEXT NOT NULL, code TEXT NOT NULL, essais INTEGER NOT NULL DEFAULT 0, expire INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS limites (cle TEXT NOT NULL, quand INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS limites_cle ON limites (cle, quand);
        CREATE TABLE IF NOT EXISTS branches (nom TEXT PRIMARY KEY, compte TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS journal (quand INTEGER NOT NULL, compte TEXT, nom TEXT, action TEXT NOT NULL, detail TEXT);');
}
if (!sql('SELECT 1 FROM comptes LIMIT 1')->fetch() && !empty($config['admin']['email'])) {
    sql('INSERT INTO comptes (id, email, nom, role, cree) VALUES (?, ?, ?, ?, ?)',
        [alea(12), courriel($config['admin']['email']), $config['admin']['nom'], 'admin', time()]);
}
if (random_int(1, 50) === 1) {   // ménage
    sql('DELETE FROM limites WHERE quand < ?', [time() - 86400]);
    sql('DELETE FROM defis WHERE expire < ?', [time()]);
    sql('DELETE FROM sessions WHERE cree < ? OR vu < ?', [time() - SESSION_MAX, time() - SESSION_INACTIVE]);
    sql('DELETE FROM appareils WHERE expire < ?', [time()]);
    sql('DELETE FROM journal WHERE quand < ?', [time() - 31536000]);
}

function sql(string $q, array $p = []): PDOStatement {
    global $db;
    $s = $db->prepare($q);
    $s->execute($p);
    return $s;
}
function alea(int $octets): string { return bin2hex(random_bytes($octets)); }
function champ(string $n, int $max = 500): string {
    global $entree;
    $v = $entree[$n] ?? '';
    if (!is_string($v) || strlen($v) > $max || !mb_check_encoding($v, 'UTF-8')) throw new Refus('Requête invalide.');
    return $v;
}
function courriel(string $v): string {
    $v = mb_strtolower(trim($v));
    if (strlen($v) > 190 || !filter_var($v, FILTER_VALIDATE_EMAIL)) throw new Refus('Adresse e-mail invalide.');
    return $v;
}
function empreinte(string $v): string { global $config; return hash_hmac('sha256', $v, $config['cle']); }
function journal(?array $c, string $action, string $detail = ''): void {
    sql('INSERT INTO journal VALUES (?, ?, ?, ?, ?)', [time(), $c['id'] ?? null, $c['nom'] ?? null, $action, mb_substr($detail, 0, 300)]);
}
/* Refuse au-delà de $max évènements en $duree secondes (l'adresse IP n'est gardée que sous forme d'empreinte, 24 h). */
function limiter(string $quoi, string $qui, int $max, int $duree): void {
    $cle = empreinte($quoi . '|' . $qui);
    if ((int) sql('SELECT COUNT(*) FROM limites WHERE cle = ? AND quand > ?', [$cle, time() - $duree])->fetchColumn() >= $max)
        throw new Refus('Trop de tentatives. Patiente quelques minutes avant de réessayer.', 429);
    sql('INSERT INTO limites VALUES (?, ?)', [$cle, time()]);
}
function ip(): string { return $_SERVER['REMOTE_ADDR'] ?? ''; }

/* ------------------------------------------------------------ cookies et sessions */
function cookieNom(string $n): string { global $dev; return ($dev ? '' : '__Host-') . 'agora_' . $n; }
function poserCookie(string $n, string $v, int $duree): void {
    global $dev;
    setcookie(cookieNom($n), $v, ['expires' => $duree ? time() + $duree : 1, 'path' => '/', 'secure' => !$dev, 'httponly' => true, 'samesite' => 'Strict']);
}
function compteConnecte(): ?array {
    $j = $_COOKIE[cookieNom('s')] ?? '';
    if (!is_string($j) || strlen($j) !== 64) return null;
    $h = hash('sha256', $j);
    $s = sql('SELECT * FROM sessions WHERE h = ?', [$h])->fetch();
    if (!$s || $s['cree'] < time() - SESSION_MAX || $s['vu'] < time() - SESSION_INACTIVE) return null;
    if ($s['vu'] < time() - 60) sql('UPDATE sessions SET vu = ? WHERE h = ?', [time(), $h]);
    $c = sql('SELECT * FROM comptes WHERE id = ?', [$s['compte']])->fetch();
    return $c ?: null;
}
function exiger(string $role = 'redacteur'): array {
    $c = compteConnecte();
    if (!$c) throw new Refus('Ta session a expiré. Reconnecte-toi.', 401);
    if (array_search($c['role'], ROLES, true) < array_search($role, ROLES, true)) throw new Refus('Tu n’as pas le droit de faire cette action.', 403);
    return $c;
}
function estChef(array $c): bool { return $c['role'] !== 'redacteur'; }
function ouvrirSession(array $c, bool $retenir): array {
    $j = alea(32);
    sql('INSERT INTO sessions VALUES (?, ?, ?, ?)', [hash('sha256', $j), $c['id'], time(), time()]);
    poserCookie('s', $j, SESSION_MAX);
    if ($retenir) {
        $a = alea(32);
        sql('INSERT INTO appareils VALUES (?, ?, ?)', [hash('sha256', $a), $c['id'], time() + APPAREIL_DUREE]);
        poserCookie('a', $a, APPAREIL_DUREE);
    }
    sql('UPDATE comptes SET vu = ? WHERE id = ?', [time(), $c['id']]);
    journal($c, 'connexion');
    return ['compte' => fiche($c)];
}
function fiche(array $c): array { return ['id' => $c['id'], 'nom' => $c['nom'], 'email' => $c['email'], 'role' => $c['role'], 'auteur' => $c['auteur']]; }
function appareilConnu(array $c): bool {
    $a = $_COOKIE[cookieNom('a')] ?? '';
    return is_string($a) && strlen($a) === 64
        && (bool) sql('SELECT 1 FROM appareils WHERE h = ? AND compte = ? AND expire > ?', [hash('sha256', $a), $c['id'], time()])->fetch();
}
function toutDeconnecter(string $id): void {
    sql('DELETE FROM sessions WHERE compte = ?', [$id]);
    sql('DELETE FROM appareils WHERE compte = ?', [$id]);
    sql('DELETE FROM defis WHERE compte = ?', [$id]);
}

/* ------------------------------------------------------------ mots de passe et codes */
function hacher(string $m): string { return password_hash($m, PASSWORD_ARGON2ID, ['memory_cost' => 19456, 'time_cost' => 3, 'threads' => 1]); }
function verifierMdp(?string $h, string $m): bool {
    // même durée de calcul quand le compte n'existe pas, pour ne rien révéler
    static $leurre = '$argon2id$v=19$m=19456,t=3,p=1$NEVzOXF3Ti5kaTdBYnZqZA$48aFcOcWMq7h+Szgi+i5fYVR1ugsVC0IoQLpgCTJJSE';
    $ok = password_verify($m, $h ?? $leurre);
    return $h !== null && $ok;
}
function controlerMdp(string $m, string $email, string $nom): void {
    if (mb_strlen($m) < 12) throw new Refus('Choisis un mot de passe d’au moins 12 caractères.');
    if (strlen($m) > 200) throw new Refus('Mot de passe trop long.');
    $types = preg_match('/[a-z]/', $m) + preg_match('/[A-Z]/', $m) + preg_match('/[0-9]/', $m) + preg_match('/[^A-Za-z0-9]/', $m);
    if (mb_strlen($m) < 20 && $types < 3) throw new Refus('Mélange au moins trois types de caractères (minuscules, majuscules, chiffres, symboles), ou fais une phrase de 20 caractères.');
    $bas = mb_strtolower($m);
    $mots = ['agora', 'azerty', 'qwerty', '123456', 'motdepasse', 'password', 'abcdef', explode('@', $email)[0], mb_strtolower(explode(' ', $nom)[0])];
    foreach ($mots as $x) if (strlen($x) > 2 && str_contains($bas, $x)) throw new Refus('Mot de passe trop prévisible : évite ton prénom, ton adresse, « agora », « azerty »…');
    if (preg_match('/(.)\1{3,}/u', $m)) throw new Refus('Évite les caractères répétés.');
}
function creerDefi(string $type, array $c, string $email): string {
    limiter('envoi', $c['id'], 6, 3600);
    limiter('envoi-jour', $c['id'], 12, 86400);
    $id = alea(16);
    $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    sql('DELETE FROM defis WHERE compte = ? AND type = ?', [$c['id'], $type]);
    sql('INSERT INTO defis (id, type, compte, email, code, expire) VALUES (?, ?, ?, ?, ?, ?)', [$id, $type, $c['id'], $email, empreinte($id . '|' . $code), time() + CODE_DUREE]);
    $pourquoi = ['connexion' => 'te connecter à l’espace rédaction', 'oubli' => 'choisir ton mot de passe', 'email' => 'confirmer ta nouvelle adresse e-mail'][$type];
    $alerte = $type === 'connexion' ? 'Tu n’es pas à l’origine de cette demande ? Quelqu’un connaît ton mot de passe : change-le vite.' : 'Tu n’es pas à l’origine de cette demande ? Ignore ce message.';
    envoyerMail($email, "$code : ton code Agora", ['titre' => 'Ton code de vérification', 'texte' => ["Bonjour,", "Voici ton code pour $pourquoi :"],
        'code' => $code, 'apres' => ['Il est valable 10 minutes.'], 'note' => ['Ne communique ce code à personne : l’équipe Agora ne te le demandera jamais.', $alerte]]);
    return $id;
}
function verifierDefi(array $types): array {
    $id = champ('defi', 64);
    $code = preg_replace('/\s+/', '', champ('code', 20));
    limiter('code', ip(), 40, 900);
    $faux = new Refus('Code incorrect ou expiré.', 403);
    // l'essai est compté AVANT la vérification : impossible d'en faire plus en envoyant tout en même temps
    if (sql('UPDATE defis SET essais = essais + 1 WHERE id = ? AND essais < ? AND expire > ?', [$id, CODE_ESSAIS, time()])->rowCount() !== 1) throw $faux;
    $d = sql('SELECT * FROM defis WHERE id = ?', [$id])->fetch();
    // au plus 15 essais de code par compte et par jour, quel que soit le nombre de codes demandés
    if ($d) limiter('essais-jour', $d['compte'], 15, 86400);
    if (!$d || !in_array($d['type'], $types, true) || !hash_equals($d['code'], empreinte($id . '|' . $code))) throw $faux;
    if (sql('DELETE FROM defis WHERE id = ?', [$id])->rowCount() !== 1) throw $faux;
    return $d;
}
/* Lien personnel pour choisir son mot de passe : envoyé par un administrateur, valable 7 jours, une seule fois.
   Seule son empreinte est gardée. */
function liens(): void { sql('CREATE TABLE IF NOT EXISTS liens (h TEXT PRIMARY KEY, compte TEXT NOT NULL, expire INTEGER NOT NULL)'); }
function lienMdp(string $compte): string {
    liens();
    $j = alea(24);
    sql('DELETE FROM liens WHERE compte = ? OR expire < ?', [$compte, time()]);
    sql('INSERT INTO liens VALUES (?, ?, ?)', [hash('sha256', $j), $compte, time() + 604800]);
    return 'https://agora-media.fr/redaction/#/mot-de-passe/' . $j;
}
function compteDuLien(): array {
    liens();
    $j = $GLOBALS['entree']['jeton'] ?? '';
    $c = is_string($j) && preg_match('~^[0-9a-f]{48}$~D', $j)
        ? sql('SELECT c.* FROM liens l JOIN comptes c ON c.id = l.compte WHERE l.h = ? AND l.expire > ?', [hash('sha256', $j), time()])->fetch() : false;
    return $c ?: throw new Refus('Ce lien n’est plus valable. Demande un nouveau lien à un administrateur d’Agora.', 403);
}
function envoyerLien(array $c, string $de): void {
    envoyerMail($c['email'], 'Choisis ton mot de passe Agora', ['titre' => 'Choisis ton mot de passe',
        'texte' => ["Bonjour {$c['nom']},", "$de t’envoie un lien personnel pour choisir un nouveau mot de passe dans l’espace rédaction d’Agora."],
        'bouton' => ['Choisir mon mot de passe', lienMdp($c['id'])], 'apres' => ['Il est valable 7 jours et ne fonctionne qu’une fois.'],
        'note' => ['Ne transmets ce message à personne.']]);
}
/* Plus aucun administrateur ne peut se connecter : déposer par FTP « secours.txt », contenant l'adresse
   d'un administrateur, à côté de la base. Il reçoit un lien, puis le fichier est supprimé. */
function secours(): void {
    global $prive;
    $f = $prive . '/secours.txt';
    if (!is_file($f)) return;
    $e = mb_strtolower(trim((string) file_get_contents($f, false, null, 0, 300)));
    if (!@unlink($f)) return;
    $c = sql("SELECT * FROM comptes WHERE email = ? AND role = 'admin'", [$e])->fetch();
    if ($c) { envoyerLien($c, 'Le secours d’Agora'); journal($c, 'lien de secours envoyé'); }
}
function masquer(string $e): string { [$a, $b] = explode('@', $e, 2); return mb_substr($a, 0, 2) . '•••@' . $b; }

/* ------------------------------------------------------------ envoi d'e-mails */
/* Version texte (messageries simples) et version mise en page aux couleurs d'Agora.
   $m : titre, texte[], code?, bouton? [libellé, adresse], apres[]?, note[]? */
function mailTexte(array $m): string {
    $p = $m['texte'];
    if (isset($m['code'])) $p[] = '    ' . $m['code'];
    if (isset($m['copier'])) $p[] = $m['copier'];
    if (isset($m['bouton'])) $p[] = $m['bouton'][0] . ' : ' . $m['bouton'][1];
    return implode("\n\n", array_merge($p, $m['apres'] ?? [], $m['note'] ?? [], ['Agora'])) . "\n";
}
function mailHtml(array $m): string {
    // espace insécable avant « ? ! : ; » pour éviter qu'ils passent seuls à la ligne
    $e = fn (string $v): string => preg_replace('/ ([?!:;])/', "\u{A0}$1", htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'));
    $titre = "Commissioner,'Arial Black','Helvetica Neue',Arial,sans-serif";
    $police = "Fustat,'Helvetica Neue',Helvetica,Arial,sans-serif";
    $para = fn (array $l, string $style): string => implode('', array_map(fn ($x) => "<p style=\"margin:0 0 14px;font-family:$police;$style\">" . $e($x) . '</p>', $l));
    $corps = $para($m['texte'], 'font-size:16px;line-height:1.55;color:#1a1a1a');
    if (isset($m['code'])) $corps .= '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0 22px"><tr><td align="center" bgcolor="#fff8ee" style="background:#fff8ee;border:2px solid #ff4d25;border-radius:20px;padding:22px 8px">'
        . "<span style=\"font-family:$titre;font-size:42px;line-height:1;font-weight:800;letter-spacing:9px;padding-left:9px;color:#ff4d25\">" . $e($m['code']) . '</span></td></tr></table>';
    if (isset($m['copier'])) $corps .= '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px;table-layout:fixed"><tr><td bgcolor="#fff8ee" style="background:#fff8ee;border:2px solid #ff4d25;border-radius:15px;padding:14px 16px;word-break:break-all">'
        . "<span style=\"font-family:Menlo,Consolas,monospace;font-size:14px;line-height:1.5;color:#1a1a1a;-webkit-user-select:all;user-select:all\">" . $e($m['copier']) . '</span></td></tr></table>';
    if (isset($m['bouton'])) $corps .= '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:10px 0 22px"><tr><td bgcolor="#ff4d25" style="background:#ff4d25;border-radius:15px">'
        . '<a href="' . $e($m['bouton'][1]) . "\" style=\"display:inline-block;padding:15px 28px;font-family:$titre;font-size:16px;font-weight:800;color:#ffffff;text-decoration:none\">" . $e($m['bouton'][0]) . '</a></td></tr></table>';
    $corps .= $para($m['apres'] ?? [], 'font-size:16px;line-height:1.55;color:#1a1a1a');
    if (!empty($m['note'])) $corps .= '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px"><tr><td style="border-left:4px solid #01a4a0;padding:2px 0 0 14px">' . $para($m['note'], 'font-size:14px;line-height:1.5;color:#5c5551') . '</td></tr></table>';
    $apercu = $e(implode(' ', array_slice($m['texte'], 1)) . ' ' . ($m['apres'][0] ?? ''));
    return '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>' . $e($m['titre']) . '</title></head>'
        . '<body style="margin:0;padding:0;background:#fff8ee"><div style="display:none;max-height:0;overflow:hidden;opacity:0">' . $apercu . '</div>'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#fff8ee" style="background:#fff8ee"><tr><td align="center" style="padding:28px 14px">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:30px;overflow:hidden;border-collapse:separate;border:1px solid #f6e6d3" bgcolor="#ffffff">'
        . '<tr><td bgcolor="#ff4d25" style="background:#ff4d25;background-image:linear-gradient(100deg,#ff4d25,#ff7a41);border-radius:29px 29px 0 0;padding:26px 32px"><img src="cid:logo@agora-media.fr" width="140" alt="Agora" style="display:block;border:0;width:140px;height:auto;font-family:' . $titre . ';font-size:26px;font-weight:800;color:#ffffff"></td></tr>'
        . "<tr><td style=\"padding:32px 32px 24px\"><h1 style=\"margin:0 0 18px;font-family:$titre;font-size:26px;line-height:1.2;font-weight:800;color:#ff4d25\">" . $e($m['titre']) . '</h1>' . $corps . '</td></tr></table>'
        . "<p style=\"margin:20px 0 0;font-family:$police;font-size:13px;line-height:1.5;color:#6f6661\"><strong style=\"color:#01817e\">Questionner. Comprendre. Débattre.</strong><br><a href=\"https://agora-media.fr/\" style=\"color:#6f6661\">agora-media.fr</a></p>"
        . '</td></tr></table></body></html>';
}
function mailCorps(array $m): string {
    $alt = 'alt-' . alea(12); $lie = 'lie-' . alea(12);
    $bloc = fn (string $type, string $v, string $plus = ''): string => "Content-Type: $type\r\nContent-Transfer-Encoding: base64\r\n$plus\r\n" . chunk_split(base64_encode($v));
    if (isset($m['piece'])) {   // [nom du fichier, type, contenu]
        [$nom, $type, $v] = $m['piece'];
        unset($m['piece']);
        $mix = 'mix-' . alea(12);
        return "Content-Type: multipart/mixed; boundary=\"$mix\"\r\n\r\n--$mix\r\n" . mailCorps($m) . "--$mix\r\n"
            . $bloc("$type; name=\"$nom\"", $v, "Content-Disposition: attachment; filename=\"$nom\"\r\n") . "--$mix--\r\n";
    }
    return "Content-Type: multipart/alternative; boundary=\"$alt\"\r\n\r\n--$alt\r\n" . $bloc('text/plain; charset=utf-8', str_replace("\n", "\r\n", mailTexte($m)))
        . "--$alt\r\nContent-Type: multipart/related; type=\"text/html\"; boundary=\"$lie\"\r\n\r\n--$lie\r\n" . $bloc('text/html; charset=utf-8', mailHtml($m))
        . "--$lie\r\n" . $bloc('image/png; name="agora.png"', (string) file_get_contents(__DIR__ . '/logo.png'), "Content-ID: <logo@agora-media.fr>\r\nContent-Disposition: inline; filename=\"agora.png\"\r\n")
        . "--$lie--\r\n--$alt--\r\n";
}
function envoyerMail(string $a, string $sujet, array $message): void {
    global $config, $dev;
    $s = $config['smtp'];
    $a = courriel($a);
    $f = @stream_socket_client($s['hote'], $n, $m, 15, STREAM_CLIENT_CONNECT, stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]));
    if (!$f) throw new Refus('L’envoi de l’e-mail a échoué. Réessaie dans un instant.', 503);
    stream_set_timeout($f, 15);
    $dire = function (?string $ligne, string $attendu) use ($f) {
        if ($ligne !== null) fwrite($f, $ligne . "\r\n");
        do { $r = (string) fgets($f, 1000); } while (strlen($r) > 3 && $r[3] === '-');
        if (!str_starts_with($r, $attendu)) { error_log('agora smtp: ' . substr($r, 0, 120)); throw new Refus('L’envoi de l’e-mail a échoué. Réessaie dans un instant.', 503); }
    };
    try {
        $dire(null, '220');
        $dire('EHLO www.agora-media.fr', '250');
        $dire('AUTH PLAIN ' . base64_encode("\0" . $s['identifiant'] . "\0" . $s['mdp']), '235');
        $dire('MAIL FROM:<' . $s['identifiant'] . '>', '250');
        $dire("RCPT TO:<$a>", '25');
        $dire('DATA', '354');
        $dire('From: Agora <' . $s['identifiant'] . ">\r\nTo: <$a>\r\nSubject: =?UTF-8?B?" . base64_encode($sujet) . "?=\r\nDate: " . date('r')
            . "\r\nMessage-ID: <" . alea(12) . "@agora-media.fr>\r\nMIME-Version: 1.0\r\nAuto-Submitted: auto-generated\r\n" . mailCorps($message) . '.', '250');
        fwrite($f, "QUIT\r\n");
    } finally { fclose($f); }
}
function prevenir(string $a, string $sujet, string $texte, string $titre): void {
    try { envoyerMail($a, $sujet, ['titre' => $titre, 'texte' => ['Bonjour,', $texte], 'note' => ['Ce n’est pas toi ? Préviens vite un administrateur.']]); } catch (Throwable) { /* information seulement */ }
}

/* ------------------------------------------------------------ GitHub */
final class ErreurGitHub extends Exception { public function __construct(public int $statut, string $m) { parent::__construct($m); } }
function gh(string $methode, string $chemin, ?array $corps = null, string $qui = 'robot', bool $brut = false): mixed {
    global $config;
    $c = curl_init($config['github_api'] . $chemin);
    $h = ['Accept: application/vnd.github.' . ($brut ? 'raw+json' : '') . ($brut ? '' : 'json'), 'X-GitHub-Api-Version: 2022-11-28',
        'Authorization: Bearer ' . $config[$qui === 'validation' ? 'jeton_validation' : 'jeton_robot']];
    $o = [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 25, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_USERAGENT => 'agora-redaction', CURLOPT_CUSTOMREQUEST => $methode, CURLOPT_FOLLOWLOCATION => false];
    if ($corps !== null) { $o[CURLOPT_POSTFIELDS] = json_encode($corps, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR); $h[] = 'Content-Type: application/json'; }
    curl_setopt_array($c, $o + [CURLOPT_HTTPHEADER => $h]);
    $r = curl_exec($c);
    $st = (int) curl_getinfo($c, CURLINFO_HTTP_CODE);
    if ($r === false || $st === 0) throw new Refus('GitHub ne répond pas. Réessaie dans un instant.', 502);
    if ($st === 204) return null;
    $d = $brut && $st < 300 ? $r : json_decode($r, true);
    if ($st >= 300) throw new ErreurGitHub($st, is_array($d) ? (string) ($d['message'] ?? '') : '');
    return $d;
}
function repo(string $suite): string { return '/repos/' . DEPOT . $suite; }
function segments(string $p): string { return implode('/', array_map('rawurlencode', explode('/', $p))); }
function nfc(string $s): string { return class_exists('Normalizer') ? Normalizer::normalize($s, Normalizer::FORM_C) : $s; }
function lireFichierMain(string $p): ?string {
    try { return gh('GET', repo('/contents/' . segments($p) . '?ref=main'), null, 'robot', true); }
    catch (ErreurGitHub $e) { if ($e->statut === 404) return null; throw $e; }
}
function pointeBranche(string $b): ?string {
    try { return gh('GET', repo('/git/ref/heads/' . segments($b)))['object']['sha']; }
    catch (ErreurGitHub $e) { if ($e->statut === 404) return null; throw $e; }
}

const BRANCHE = '~^redaction/[a-z0-9-]{1,160}$~D';
const BRANCHE_ROBOT = '~^redaction/robot-[0-9a-f]{12}$~D';
const ARTICLE = '~^_contenu/articles/([\p{L}\p{N}-]{1,140})\.json$~uD';
const IMAGE = '~^assets/img/articles/[a-zA-Z0-9._-]{1,120}\.(jpe?g|png|webp|avif)$~D';
const IMAGE_ENVOI = '~^assets/img/articles/[a-z0-9-]{1,100}\.jpg$~D';
const EFFACABLE = ['~^assets/img/partage/[a-zA-Z0-9._-]{1,120}\.jpg$~D', '~^article/[\p{L}\p{N}-]{1,140}\.html$~uD'];
const EQUIPE = '_contenu/equipe.json';
const QUESTIONS = '_contenu/rubriques.json';
const RUBRIQUES = ['société', 'économie', 'international', 'histoire', 'institutions'];

function branche(): string {
    $b = champ('branche', 200);
    if (!preg_match(BRANCHE, $b)) throw new Refus('Brouillon invalide.');
    return $b;
}
/* Les guides du robot sont réservés aux administrateurs jusqu'à leur publication. */
function reserveAdmin(array $c, string $b): void {
    if (preg_match(BRANCHE_ROBOT, $b) && $c['role'] !== 'admin' && $c['id'] !== 'robot') throw new Refus('Les guides du robot sont réservés aux administrateurs.', 403);
}
/* Un rédacteur ne touche qu'à ses propres brouillons. */
function droitBranche(array $c, string $b): void {
    reserveAdmin($c, $b);
    if (estChef($c)) return;
    if (sql('SELECT compte FROM branches WHERE nom = ?', [$b])->fetchColumn() === $c['id']) return;
    if ($c['auteur']) {   // co-rédacteur de l'article de ce brouillon
        foreach (gh('GET', repo('/compare/main...' . segments($b)))['files'] ?? [] as $f) {
            if (!preg_match(ARTICLE, nfc($f['filename'])) || $f['status'] === 'removed') continue;
            $a = json_decode((string) gh('GET', repo('/contents/' . segments($f['filename']) . '?ref=' . rawurlencode($b)), null, 'robot', true), true);
            if (in_array($c['auteur'], $a['auteurs'] ?? [], true)) return;
        }
    }
    throw new Refus('Ce brouillon appartient à quelqu’un d’autre.', 403);
}
/* Introduction et questions des rubriques : texte simple, 3 questions au maximum (6 pour « À propos »). */
function controlerQuestions(mixed $d): void {
    $cles = is_array($d) ? array_map(nfc(...), array_map(strval(...), array_keys($d))) : [];
    sort($cles); $attendues = [...RUBRIQUES, 'tous-les-articles', 'à-propos']; sort($attendues);
    if ($cles !== $attendues) throw new Refus('Questions invalides.');
    $simple = fn ($v, int $max): bool => is_string($v) && mb_strlen($v) <= $max && !preg_match('/[<>]/', $v);
    foreach ($d as $page => $r) {
        $max = nfc((string) $page) === 'à-propos' ? 6 : 3;
        if (!is_array($r) || !$simple($r['intro'] ?? null, 400) || !is_array($r['questions'] ?? null) || !array_is_list($r['questions']) || count($r['questions']) > $max) throw new Refus('Questions invalides.');
        foreach ($r['questions'] as $q) {
            if (!is_array($q) || !$simple($q['question'] ?? null, 120) || !$simple($q['reponse'] ?? null, 500) || trim($q['question']) === '' || trim($q['reponse']) === '') throw new Refus('Question ou réponse invalide.');
            if (!is_string($q['article'] ?? null) || !preg_match('~^[\p{L}\p{N}-]{0,140}$~uD', $q['article'])) throw new Refus('Article lié invalide.');
            if (!is_string($q['source'] ?? null) || !preg_match('~^(https://[^\s<>"]{1,400})?$~uD', $q['source'])) throw new Refus('Adresse de source invalide.');
            if (!is_string($q['relire'] ?? null) || !preg_match('~^(\d{4}-\d\d-\d\d)?$~D', $q['relire'])) throw new Refus('Date de relecture invalide.');
        }
    }
}
/* Images dans le texte : hébergées par Agora, décrites et créditées, comme l'image principale. */
function controlerImagesDuTexte(string $corps): void {
    $n = preg_match_all('~<\s*img\b~i', $corps);
    if ($n > 6) throw new Refus('Trop d’images dans le texte : 4 au maximum en plus de l’image principale.');
    preg_match_all('~<figure>\s*<img src="\.\./(assets/img/articles/[^"]+)" alt="([^"]*)">\s*<figcaption>([^<]*)</figcaption>\s*</figure>~u', $corps, $m, PREG_SET_ORDER);
    if (count($m) !== $n) throw new Refus('Une image du texte est invalide, ou n’a pas de crédit.');
    foreach ($m as $x) {
        if (!preg_match(IMAGE, $x[1])) throw new Refus('Image du texte invalide.');
        if (trim($x[2]) === '') throw new Refus('Décris chaque image du texte (texte alternatif).');
        if (mb_strlen(trim(str_replace('©', '', html_entity_decode($x[3], ENT_QUOTES, 'UTF-8')))) < 2) throw new Refus('Indique le crédit de chaque image du texte (ex. « © AFP »).');
    }
}
function controlerFichier(array $c, array $f, array $equipe): array {
    $p = $f['chemin'] ?? null;
    if (!is_string($p) || strlen($p) > 400 || !mb_check_encoding($p, 'UTF-8')) throw new Refus('Fichier invalide.');
    $p = nfc($p);
    if (!empty($f['supprimer'])) {
        $ok = preg_match(ARTICLE, $p) || preg_match(IMAGE, $p);
        foreach (EFFACABLE as $r) $ok = $ok || preg_match($r, $p);
        if (!$ok || !estChef($c)) throw new Refus('Suppression refusée.', 403);
        return ['path' => $p, 'supprimer' => true];
    }
    if ($p === EQUIPE) {
        if ($c['role'] !== 'admin') throw new Refus('Seul un administrateur peut modifier l’équipe.', 403);
        $d = json_decode((string) ($f['contenu'] ?? ''), true);
        if (!is_array($d) || !$d) throw new Refus('Équipe invalide.');
        foreach ($d as $k => $m) if (!preg_match('~^[a-z0-9-]{1,80}$~D', (string) $k) || !is_array($m) || !is_string($m['nom'] ?? null) || preg_match('/[<>"]/', $m['nom'])) throw new Refus('Équipe invalide.');
        return ['path' => $p, 'contenu' => (string) $f['contenu']];
    }
    if ($p === QUESTIONS) {
        if (!estChef($c)) throw new Refus('Seul un rédacteur en chef peut modifier les questions.', 403);
        $t = $f['contenu'] ?? null;
        controlerQuestions(is_string($t) && strlen($t) < 60_000 ? json_decode($t, true) : null);
        return ['path' => $p, 'contenu' => $t];
    }
    if (preg_match(ARTICLE, $p)) {
        $t = $f['contenu'] ?? null;
        $d = is_string($t) && strlen($t) < 500_000 ? json_decode($t, true) : null;
        if (!is_array($d) || !is_array($d['auteurs'] ?? null) || !is_string($d['titre'] ?? null) || !is_string($d['corps'] ?? null)) throw new Refus('Article invalide.');
        foreach ($d['auteurs'] as $a) if (!is_string($a) || ($a !== '' && !isset($equipe[$a]))) throw new Refus('Rédacteur inconnu.');
        if (isset($d['video']) && !(is_array($d['video']) && preg_match('~^[A-Za-z0-9_-]{11}$~D', (string) ($d['video']['id'] ?? '')) && is_string($d['video']['titre'] ?? null))) throw new Refus('Vidéo invalide.');
        if (isset($d['accroche']) && !(is_string($d['accroche']) && mb_strlen($d['accroche']) <= 120)) throw new Refus('Question d’accroche invalide.');
        if (isset($d['similaires']) && !(is_array($d['similaires']) && array_is_list($d['similaires']) && count($d['similaires']) <= 2
            && array_all($d['similaires'], fn ($s) => is_string($s) && preg_match('~^[\p{L}\p{N}-]{1,140}$~uD', $s)))) throw new Refus('Articles similaires invalides.');
        controlerImagesDuTexte($d['corps']);
        $img = $d['image'] ?? '';
        if ($img !== '' && $img !== null && !(is_string($img) && preg_match(IMAGE, $img))) throw new Refus('Image invalide.');
        if (!estChef($c)) {
            if ($c['auteur'] && !in_array($c['auteur'], $d['auteurs'], true)) throw new Refus('Tu dois être rédacteur ou co-rédacteur de l’article.', 403);
            if (($d['publie'] ?? true) !== true) throw new Refus('Seul un rédacteur en chef peut dépublier.', 403);
            $main = lireFichierMain($p);
            if ($main !== null && (!$c['auteur'] || !in_array($c['auteur'], json_decode($main, true)['auteurs'] ?? [], true))) throw new Refus('Cet article appartient à un autre rédacteur.', 403);
        }
        return ['path' => $p, 'contenu' => $t];
    }
    if (preg_match(IMAGE_ENVOI, $p)) {
        $bin = base64_decode((string) ($f['base64'] ?? ''), true);
        if ($bin === false || strlen($bin) > 4_000_000) throw new Refus('Image invalide ou trop lourde.');
        $i = @getimagesizefromstring($bin);
        if (!$i || $i[2] !== IMAGETYPE_JPEG || $i[0] > 4000 || $i[1] > 4000) throw new Refus('L’image doit être un JPEG.');
        if (!estChef($c) && lireFichierMain($p) !== null) throw new Refus('Cette image existe déjà.', 403);
        return ['path' => $p, 'binaire' => $bin];
    }
    throw new Refus('Ce fichier ne peut pas être modifié depuis l’espace rédaction.', 403);
}

/* Commit sur une branche de brouillon, créée au besoin depuis main. */
function enregistrer(array $c): array {
    $b = branche();
    global $entree;
    $fichiers = $entree['fichiers'] ?? null;
    if (!is_array($fichiers) || !$fichiers || count($fichiers) > 12) throw new Refus('Requête invalide.');
    reserveAdmin($c, $b);
    $tete = pointeBranche($b);
    if ($tete !== null) droitBranche($c, $b);
    $equipe = json_decode((string) lireFichierMain(EQUIPE), true) ?: [];
    $prets = [];
    foreach ($fichiers as $f) { if (!is_array($f)) throw new Refus('Requête invalide.'); $prets[] = controlerFichier($c, $f, $equipe); }
    $base = $tete ?? pointeBranche('main');
    $arbre = [];
    // images ajoutées par ce brouillon mais que l'article n'utilise plus : retirées, elles n'iront pas sur le site
    $textes = array_column(array_filter($prets, fn ($f) => preg_match(ARTICLE, $f['path']) && isset($f['contenu'])), 'contenu');
    if ($tete !== null && count($textes) === 1) {
        $d = json_decode($textes[0], true);
        foreach (gh('GET', repo("/compare/main...$tete"))['files'] ?? [] as $f) {
            if (($f['status'] ?? '') !== 'added' || !preg_match(IMAGE, $f['filename']) || in_array($f['filename'], array_column($prets, 'path'), true)) continue;
            if ($f['filename'] !== ($d['image'] ?? '') && !str_contains($d['corps'], $f['filename'])) $arbre[] = ['path' => $f['filename'], 'mode' => '100644', 'type' => 'blob', 'sha' => null];
        }
    }
    foreach ($prets as $f) {
        $sha = null;
        if (empty($f['supprimer'])) $sha = gh('POST', repo('/git/blobs'), ['content' => base64_encode($f['binaire'] ?? $f['contenu']), 'encoding' => 'base64'])['sha'];
        $arbre[] = ['path' => $f['path'], 'mode' => '100644', 'type' => 'blob', 'sha' => $sha];
    }
    $t = gh('POST', repo('/git/trees'), ['base_tree' => gh('GET', repo("/git/commits/$base"))['tree']['sha'], 'tree' => $arbre])['sha'];
    $message = trim(preg_replace('/[\x00-\x09\x0b-\x1f]/', '', champ('message', 1000))) ?: 'Espace rédaction';
    $n = gh('POST', repo('/git/commits'), ['message' => $message, 'tree' => $t, 'parents' => [$base]])['sha'];
    if ($tete !== null) gh('PATCH', repo('/git/refs/heads/' . segments($b)), ['sha' => $n, 'force' => false]);
    else { gh('POST', repo('/git/refs'), ['ref' => "refs/heads/$b", 'sha' => $n]); sql('INSERT OR REPLACE INTO branches VALUES (?, ?)', [$b, $c['id']]); }
    journal($c, 'enregistrement', $b);
    return ['sha' => $n];
}
function proposition(int $n): array {
    $p = gh('GET', repo("/pulls/$n"));
    if ($p['state'] !== 'open' || $p['base']['ref'] !== 'main' || !preg_match(BRANCHE, $p['head']['ref']) || ($p['head']['repo']['full_name'] ?? '') !== DEPOT)
        throw new Refus('Cette proposition n’est plus valable.', 409);
    return $p;
}
/* Article à relire : e-mail aux rédacteurs en chef et aux administrateurs, sauf à la personne qui l'envoie.
   Trois cas : nouvel article, modification d'un article en ligne, article renvoyé après des corrections ($renvoi).
   Dépublier, supprimer, FAQ et équipe ne préviennent personne : c'est validé aussitôt par qui le demande.
   Les guides du robot ont leur propre message, réservé aux administrateurs (deposerGuide). */
function prevenirRelecture(array $c, string $b, int $n, bool $renvoi = false): void {
    try {
        if (preg_match(BRANCHE_ROBOT, $b)) return;
        foreach (gh('GET', repo('/compare/main...' . segments($b)))['files'] ?? [] as $f) {
            if (!in_array($f['status'], ['added', 'modified'], true) || !preg_match(ARTICLE, nfc($f['filename']))) continue;
            $a = json_decode((string) gh('GET', repo('/contents/' . segments($f['filename']) . '?ref=' . rawurlencode($b)), null, 'robot', true), true);
            $nouveau = $f['status'] === 'added';
            if (!$nouveau && (json_decode((string) lireFichierMain(nfc($f['filename'])), true)['publie'] ?? true) !== ($a['publie'] ?? true)) return;   // dépublier ou republier
            $titre = trim(html_entity_decode(strip_tags((string) ($a['titre'] ?? '')), ENT_QUOTES | ENT_HTML5, 'UTF-8')) ?: 'Sans titre';
            [$sujet, $entete, $phrase] = match (true) {
                $renvoi => ['Article corrigé à relire', 'Un article corrigé à relire', "a corrigé « $titre » et le renvoie en relecture."],
                $nouveau => ['Un article à relire', 'Un nouvel article à relire', "propose un article : « $titre »."],
                default => ['Une modification à relire', 'Une modification à relire', "propose une modification de « $titre », déjà en ligne."]};
            foreach (sql("SELECT * FROM comptes WHERE role IN ('chef', 'admin') AND mdp IS NOT NULL AND id <> ?", [$c['id']])->fetchAll() as $x) {
                try {
                    envoyerMail($x['email'], "$sujet : $titre", ['titre' => $entete, 'texte' => ["Bonjour {$x['nom']},", "{$c['nom']} $phrase"],
                        'bouton' => [$nouveau || $renvoi ? 'Relire l’article' : 'Relire la modification', "https://agora-media.fr/redaction/#/relire/$n"],
                        'note' => ['Rien n’est publié sans la validation d’un rédacteur en chef ou d’un administrateur.']]);
                } catch (Throwable) { journal($c, 'e-mail de relecture non envoyé', $x['nom']); }
            }
            return;
        }
    } catch (Throwable $e) { error_log('agora relecture: ' . $e->getMessage()); }   // l'article est bien envoyé, l'e-mail n'est qu'une information
}
/* « Mettre à jour la proposition » : prévient une seule fois par demande de corrections. */
function renvoyer(array $c): array {
    $b = branche();
    $n = numero();
    $p = proposition($n);
    if ($p['head']['ref'] !== $b) throw new Refus('Requête invalide.');
    droitBranche($c, $b);
    $avis = array_values(array_filter(gh('GET', repo("/pulls/$n/reviews?per_page=100")), fn ($r) => in_array($r['state'], ['CHANGES_REQUESTED', 'APPROVED'], true)));
    $d = end($avis);
    if (!$d || $d['state'] !== 'CHANGES_REQUESTED') return ['ok' => true];   // déjà annoncé à l'envoi en relecture
    sql('CREATE TABLE IF NOT EXISTS renvois (numero INTEGER PRIMARY KEY, avis TEXT NOT NULL)');
    $cle = count($avis) . '|' . ($d['submitted_at'] ?? '');
    if (sql('INSERT INTO renvois VALUES (?, ?) ON CONFLICT (numero) DO UPDATE SET avis = excluded.avis WHERE avis <> excluded.avis', [$n, $cle])->rowCount() !== 1) return ['ok' => true];
    journal($c, 'article corrigé', $p['title']);
    prevenirRelecture($c, $b, $n, true);
    return ['ok' => true];
}
/* Corrections demandées : e-mail à l'auteur du brouillon et aux rédacteurs qui signent l'article. */
function prevenirCorrections(array $c, array $p, string $remarque): void {
    try {
        $b = $p['head']['ref'];
        $titre = preg_replace('/^(Article|Modification) : /u', '', $p['title']);
        $signataires = [];
        foreach (gh('GET', repo('/compare/main...' . segments($b)))['files'] ?? [] as $f) {
            if (!preg_match(ARTICLE, nfc($f['filename'])) || $f['status'] === 'removed') continue;
            $a = json_decode((string) gh('GET', repo('/contents/' . segments($f['filename']) . '?ref=' . rawurlencode($b)), null, 'robot', true), true);
            $signataires = array_merge($signataires, $a['auteurs'] ?? []);
        }
        $proprietaire = sql('SELECT compte FROM branches WHERE nom = ?', [$b])->fetchColumn();
        $lignes = array_values(array_filter(array_map('trim', preg_split('/\R/u', $remarque)), fn ($l) => $l !== ''));
        foreach (sql('SELECT * FROM comptes WHERE mdp IS NOT NULL')->fetchAll() as $x) {
            if ($x['id'] === $c['id'] || ($x['id'] !== $proprietaire && !($x['auteur'] && in_array($x['auteur'], $signataires, true)))) continue;
            try {
                envoyerMail($x['email'], "Corrections demandées : $titre", ['titre' => 'Ton article est à corriger',
                    'texte' => array_merge(["Bonjour {$x['nom']},", "{$c['nom']} a relu « $titre » et te demande des corrections :"], $lignes),
                    'bouton' => ['Corriger mon article', 'https://agora-media.fr/redaction/#/editer/' . rawurlencode($b)],
                    'apres' => ['Quand c’est corrigé, clique sur « Mettre à jour la proposition ».']]);
            } catch (Throwable) { journal($c, 'e-mail de corrections non envoyé', $x['nom']); }
        }
    } catch (Throwable) { journal($c, 'e-mail de corrections non envoyé', $p['title']); }   // la remarque, elle, est enregistrée
}
function numero(): int { global $entree; $n = $entree['numero'] ?? 0; if (!is_int($n) || $n < 1) throw new Refus('Requête invalide.'); return $n; }

/* Publication : contrôle de TOUS les fichiers modifiés, vérification automatique, validation, fusion. */
function publier(array $c, int $n, string $attendu, bool $suite = false): array {
    ignore_user_abort(true);   // page fermée en cours de route : on termine quand même
    $p = proposition($n);
    $b = $p['head']['ref'];
    reserveAdmin($c, $b);
    $sha = pointeBranche($b) ?? throw new Refus('Ce brouillon n’existe plus.', 409);
    if ($attendu !== '' && !hash_equals($sha, $attendu)) throw new Refus('L’article a été modifié entre-temps. Relis-le avant de publier.', 409);
    $fichiers = gh('GET', repo("/compare/main...$sha"))['files'] ?? [];
    if (!$fichiers || count($fichiers) > 24) throw new Refus('Cette proposition ne contient rien à publier.', 409);
    foreach ($fichiers as $f) {
        foreach (array_filter([$f['filename'], $f['previous_filename'] ?? null]) as $nom) {
            $nom = nfc($nom);
            $ok = preg_match(ARTICLE, $nom) || preg_match(IMAGE, $nom) || $nom === QUESTIONS || ($nom === EQUIPE && $c['role'] === 'admin');
            if (($f['status'] ?? '') === 'removed') foreach (EFFACABLE as $r) $ok = $ok || preg_match($r, $nom);
            if (!$ok) { journal($c, 'publication bloquée', "$b : $nom"); throw new Refus("Publication bloquée : cette proposition modifie un fichier inattendu ($nom). Préviens un administrateur.", 403); }
        }
    }
    // l'écran de relecture montre un seul article : on refuse d'en publier un second sans qu'il ait été vu
    if (count(array_filter($fichiers, fn ($f) => preg_match(ARTICLE, nfc($f['filename'])))) > 1) {
        journal($c, 'publication bloquée', "$b : plusieurs articles");
        throw new Refus('Publication bloquée : cette proposition contient plusieurs articles, dont certains ne sont pas affichés. Refuse-la et demande un article à la fois.', 403);
    }
    foreach ($fichiers as $f) {
        if (!preg_match(ARTICLE, nfc($f['filename'])) || $f['status'] === 'removed') continue;
        $a = json_decode((string) gh('GET', repo('/contents/' . segments($f['filename']) . "?ref=$sha"), null, 'robot', true), true);
        if (empty($a['image'])) throw new Refus('Ajoute une photo avant de publier.', 409);
        if (isset($a['fiche_relecture'])) throw new Refus('La fiche de relecture doit être retirée avant de publier.', 409);
        $article = [$f, $a];
    }
    $annonce = isset($article) ? annonce($c, $b, ...$article) : null;   // lu avant la fusion : après, l'ancienne version a disparu
    $v = null;
    foreach (gh('GET', repo("/commits/$sha/check-runs"))['check_runs'] ?? [] as $x) if ($x['name'] === 'Vérifier et générer') { $v = $x; break; }
    if (!$v || $v['status'] !== 'completed') {
        if (!$suite) return ['etat' => 'verification'];
        // le serveur terminera seul : la demande est liée à cette version précise de l'article et à ce compte
        fileAttente(); sql('INSERT OR REPLACE INTO file VALUES (?, ?, ?, ?, 0)', [$n, $sha, $c['id'], time()]);
        journal($c, 'publication demandée', $p['title']);
        return ['etat' => 'programme'];
    }
    if ($v['conclusion'] !== 'success') throw new Refus('La vérification automatique a échoué : l’article contient une erreur (détails sur GitHub, onglet Actions).', 409);
    $deja = array_filter(gh('GET', repo("/pulls/$n/reviews?per_page=100")), fn ($r) => $r['state'] === 'APPROVED' && $r['commit_id'] === $sha);
    if (!$deja) gh('POST', repo("/pulls/$n/reviews"), ['event' => 'APPROVE', 'commit_id' => $sha, 'body' => 'Validé par ' . $c['nom'] . ' via l’espace rédaction.'], 'validation');
    try { gh('PUT', repo("/pulls/$n/merge"), ['merge_method' => 'squash', 'sha' => $sha, 'commit_title' => $p['title'] . " (#$n)"], 'validation'); }
    catch (ErreurGitHub $e) { if (in_array($e->statut, [405, 409], true)) return ['etat' => 'finalisation']; throw $e; }
    try { gh('DELETE', repo('/git/refs/heads/' . segments($b))); } catch (ErreurGitHub) { /* déjà supprimée */ }
    sql('DELETE FROM branches WHERE nom = ?', [$b]);
    retirerDeLaFile($n);
    journal($c, 'publication', $p['title']);
    if ($annonce) { annoncesAttente(); sql('INSERT OR REPLACE INTO annonces VALUES (?, ?, ?, ?, 0)', [...$annonce, time()]); }
    foreach ($fichiers as $f) if (($f['status'] ?? '') === 'added' && preg_match(ARTICLE, nfc($f['filename']), $m)) {
        storiesAttente(); sql('INSERT OR REPLACE INTO stories VALUES (?, ?, 0)', [$m[1], time()]);
    }
    return ['etat' => 'publie'];
}

/* « Ton article est publié » : à la personne qui l'a envoyé et aux rédacteurs qui le signent, sauf à qui vient de le valider.
   Pour une modification, seulement à la personne qui l'a proposée. Dépublier ou republier n'annonce rien.
   L'e-mail part quand la page est vraiment en ligne, appelé comme les stories par /api/suite. */
function annoncesAttente(): void { sql('CREATE TABLE IF NOT EXISTS annonces (slug TEXT PRIMARY KEY, nouveau INTEGER NOT NULL, comptes TEXT NOT NULL, quand INTEGER NOT NULL, libre INTEGER NOT NULL)'); }
function annonce(array $c, string $b, array $f, array $a): ?array {
    if (!preg_match(ARTICLE, nfc($f['filename']), $m) || ($a['publie'] ?? true) !== true) return null;
    $nouveau = $f['status'] === 'added';
    if (!$nouveau && (json_decode((string) lireFichierMain(nfc($f['filename'])), true)['publie'] ?? true) !== true) return null;   // republié
    $proprietaire = sql('SELECT compte FROM branches WHERE nom = ?', [$b])->fetchColumn();
    $ids = [];
    foreach (sql('SELECT id, auteur FROM comptes WHERE mdp IS NOT NULL AND id <> ?', [$c['id']])->fetchAll() as $x)
        if ($x['id'] === $proprietaire || ($nouveau && $x['auteur'] && in_array($x['auteur'], $a['auteurs'] ?? [], true))) $ids[] = $x['id'];
    return $ids ? [$m[1], (int) $nouveau, implode(',', $ids)] : null;
}
function enLigne(string $slug): bool {
    global $config;
    $c = curl_init(($config['site'] ?? 'https://agora-media.fr') . '/article/' . rawurlencode($slug) . ($config['page'] ?? '') . '?t=' . time());
    curl_setopt_array($c, [CURLOPT_NOBODY => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_FOLLOWLOCATION => false, CURLOPT_USERAGENT => 'agora-redaction']);
    curl_exec($c);
    return (int) curl_getinfo($c, CURLINFO_HTTP_CODE) === 200;
}
function envoyerAnnonces(): int {
    ignore_user_abort(true);
    annoncesAttente();
    $reste = 0;
    foreach (sql('SELECT * FROM annonces ORDER BY quand')->fetchAll() as $x) {
        if (sql('UPDATE annonces SET libre = ? WHERE slug = ? AND libre <= ?', [time() + 60, $x['slug'], time()])->rowCount() !== 1) { $reste++; continue; }
        try {
            $a = json_decode((string) lireFichierMain("_contenu/articles/{$x['slug']}.json"), true);
            if (!$a || ($a['publie'] ?? true) !== true || time() - $x['quand'] > 86400) { sql('DELETE FROM annonces WHERE slug = ?', [$x['slug']]); continue; }   // retiré entre-temps
            // modification : la page existait déjà, on laisse au site le temps de se mettre à jour
            if ($x['nouveau'] ? !enLigne($x['slug']) : time() - $x['quand'] < 150) { $reste++; sql('UPDATE annonces SET libre = 0 WHERE slug = ?', [$x['slug']]); continue; }
            $titre = trim(html_entity_decode(strip_tags($a['titre']), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
            $restants = explode(',', $x['comptes']);
            foreach ($restants as $id) {
                if ($k = sql('SELECT * FROM comptes WHERE id = ?', [$id])->fetch())
                    envoyerMail($k['email'], $x['nouveau'] ? "Ton article est publié : $titre" : "Ta modification est publiée : $titre", [
                        'titre' => $x['nouveau'] ? 'Ton article est publié !' : 'Ta modification est publiée',
                        'texte' => ["Bonjour {$k['nom']},", $x['nouveau'] ? "Ton article « $titre » est publié sur Agora." : "Ta modification de « $titre » est en ligne sur Agora."],
                        'bouton' => ['Voir l’article', 'https://agora-media.fr/article/' . rawurlencode($x['slug'])]]);
                array_shift($restants);   // déjà prévenu : une panne au suivant ne lui renvoie rien
                sql('UPDATE annonces SET comptes = ? WHERE slug = ?', [implode(',', $restants), $x['slug']]);
            }
            sql('DELETE FROM annonces WHERE slug = ?', [$x['slug']]);
        } catch (Throwable $e) { error_log('agora annonce: ' . $e->getMessage()); $reste++; }
    }
    return $reste;
}

/* Story Instagram de chaque nouvel article : l'image est créée par GitHub à la mise en ligne (_outils/story),
   puis envoyée par e-mail au premier administrateur, avec l'adresse de l'article. Personne d'autre ne la reçoit. */
function storiesAttente(): void { sql('CREATE TABLE IF NOT EXISTS stories (slug TEXT PRIMARY KEY, quand INTEGER NOT NULL, libre INTEGER NOT NULL)'); }
function imageStory(string $slug): ?string {
    global $config;
    $c = curl_init(($config['site'] ?? 'https://agora-media.fr') . '/assets/stories/' . rawurlencode($slug) . '.jpg?t=' . time());
    curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_FOLLOWLOCATION => false, CURLOPT_USERAGENT => 'agora-redaction']);
    $r = curl_exec($c);
    return is_string($r) && (int) curl_getinfo($c, CURLINFO_HTTP_CODE) === 200 && str_starts_with($r, "\xff\xd8") && strlen($r) < 5_000_000 ? $r : null;
}
function envoyerStories(): int {
    ignore_user_abort(true);
    storiesAttente();
    // demande à la main : déposer par FTP « stories.txt », un nom d'article par ligne, à côté de ce fichier
    if (is_file($f = __DIR__ . '/stories.txt')) {
        $noms = preg_split('/\R/u', nfc((string) file_get_contents($f, false, null, 0, 2000)));
        if (@unlink($f)) foreach (array_slice($noms ?: [], 0, 5) as $n) if (preg_match('~^[\p{L}\p{N}-]{1,140}$~uD', $n = trim($n))) sql('INSERT OR REPLACE INTO stories VALUES (?, ?, 0)', [$n, time()]);
    }
    $reste = 0;
    foreach (sql('SELECT * FROM stories ORDER BY quand')->fetchAll() as $x) {
        $tard = time() - $x['quand'] > 21600;   // toujours pas d'image après 6 heures : on le dit, avec le lien
        if (sql('UPDATE stories SET libre = ? WHERE slug = ? AND libre <= ?', [time() + 60, $x['slug'], time()])->rowCount() !== 1) { $reste++; continue; }
        try {
            $a = json_decode((string) lireFichierMain("_contenu/articles/{$x['slug']}.json"), true);
            if (!$a || ($a['publie'] ?? true) !== true) { sql('DELETE FROM stories WHERE slug = ?', [$x['slug']]); continue; }   // retiré entre-temps
            $image = imageStory($x['slug']);
            if ($image === null && !$tard) { $reste++; sql('UPDATE stories SET libre = 0 WHERE slug = ?', [$x['slug']]); continue; }
            $admin = sql("SELECT * FROM comptes WHERE role = 'admin' AND mdp IS NOT NULL ORDER BY cree LIMIT 1")->fetch();
            $titre = trim(html_entity_decode(strip_tags($a['titre']), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
            $equipe = json_decode((string) lireFichierMain(EQUIPE), true) ?: [];
            $noms = array_column(array_filter(array_intersect_key($equipe, array_flip($a['auteurs'])), fn ($e) => empty($e['collectif'])), 'nom');
            $ascii = trim((string) preg_replace('/[^a-z0-9]+/', '-', strtr($x['slug'], ['é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e', 'à' => 'a', 'â' => 'a', 'ç' => 'c', 'ô' => 'o', 'ö' => 'o', 'î' => 'i', 'ï' => 'i', 'ù' => 'u', 'û' => 'u', 'œ' => 'oe'])), '-');
            $message = ['titre' => $image ? 'Ta story est prête' : 'L’image de la story manque',
                'texte' => ["« $titre » est en ligne.", $image ? 'L’image de la story est jointe à ce message.' : 'L’image n’a pas pu être créée automatiquement.',
                    'Le lien à coller sur « Lire l’article » :'],
                'copier' => 'https://agora-media.fr/article/' . rawurlencode($x['slug'])];
            if ($noms) $message['apres'] = ['À mentionner : ' . implode(' et ', $noms) . '.'];
            if ($image) $message['piece'] = ['story-' . substr($ascii, 0, 60) . '.jpg', 'image/jpeg', $image];
            if ($admin) envoyerMail($admin['email'], "Story : $titre", $message);
            sql('DELETE FROM stories WHERE slug = ?', [$x['slug']]);
            journal(null, $image ? 'story envoyée' : 'story sans image', $titre);
        } catch (Throwable $e) {
            error_log('agora story: ' . $e->getMessage());
            if (time() - $x['quand'] > 86400) sql('DELETE FROM stories WHERE slug = ?', [$x['slug']]); else $reste++;
        }
    }
    return $reste;
}

/* Publications demandées, en attente de la vérification automatique. Avancées par GitHub dès qu'elle
   se termine (.github/workflows/suite.yml), ou par l'espace rédaction s'il est ouvert.
   Tous les contrôles de publier() sont refaits à ce moment-là, avec le rôle actuel du compte. */
const FILE_MAX = 1800;   // au-delà de 30 minutes, on abandonne et on prévient
function fileAttente(): void { sql('CREATE TABLE IF NOT EXISTS file (numero INTEGER PRIMARY KEY, sha TEXT NOT NULL, compte TEXT NOT NULL, quand INTEGER NOT NULL, libre INTEGER NOT NULL)'); }
function retirerDeLaFile(int $n): void { fileAttente(); sql('DELETE FROM file WHERE numero = ?', [$n]); }
function avancerFile(): array {
    fileAttente();
    foreach (sql('SELECT * FROM file ORDER BY quand')->fetchAll() as $x) {
        // réservée une minute : deux appels simultanés ne publient pas deux fois
        if (sql('UPDATE file SET libre = ? WHERE numero = ? AND sha = ? AND libre <= ?', [time() + 60, $x['numero'], $x['sha'], time()])->rowCount() !== 1) continue;
        $c = sql('SELECT * FROM comptes WHERE id = ?', [$x['compte']])->fetch();
        $echec = null;
        try {
            if (!$c || !estChef($c)) throw new Refus('Le compte qui a demandé la publication n’en a plus le droit.', 403);
            publier($c, (int) $x['numero'], $x['sha']);
        } catch (Refus $e) { if ($e->statut < 500) $echec = $e->getMessage(); }
        catch (ErreurGitHub $e) { error_log("agora file {$e->statut}: " . $e->getMessage()); }
        if (!$echec && time() - $x['quand'] > FILE_MAX) $echec = 'La vérification automatique n’a pas abouti. Réessaie dans quelques minutes.';
        sql('UPDATE file SET libre = ? WHERE numero = ? AND sha = ?', [time() + 3, $x['numero'], $x['sha']]);
        if (!$echec || !sql('SELECT 1 FROM file WHERE numero = ? AND sha = ?', [$x['numero'], $x['sha']])->fetch()) continue;
        $titre = '#' . $x['numero'];
        try {
            $p = gh('GET', repo('/pulls/' . $x['numero']));
            $titre = preg_replace('/^(Article|Modification) : /u', '', $p['title']);
            if (!empty($p['merged'])) { retirerDeLaFile((int) $x['numero']); continue; }   // déjà publiée
        } catch (Throwable) { /* le titre n'est qu'un confort */ }
        retirerDeLaFile((int) $x['numero']);
        journal($c ?: null, 'publication échouée', "$titre : $echec");
        if ($c) try {
            envoyerMail($c['email'], "Publication impossible : $titre", ['titre' => 'L’article n’a pas été publié',
                'texte' => ["Bonjour {$c['nom']},", "« $titre » n’a pas pu être mis en ligne :", $echec],
                'bouton' => ['Revoir l’article', 'https://agora-media.fr/redaction/#/relecture']]);
        } catch (Throwable) { /* l'échec reste dans le journal */ }
    }
    return array_map('intval', sql('SELECT numero FROM file')->fetchAll(PDO::FETCH_COLUMN));
}

/* ------------------------------------------------------------ robot rédacteur
 * Sa clé ne permet qu'une chose : proposer un nouveau guide à relire, jamais le publier ni toucher à un article. */
function reglages(): void { sql('CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL)'); }
function deposerGuide(): array {
    global $entree;
    limiter('robot-ip', ip(), 20, 3600);
    reglages();
    $attendu = sql("SELECT valeur FROM reglages WHERE cle = 'robot'")->fetchColumn();
    $cle = $_SERVER['HTTP_X_AGORA_ROBOT'] ?? '';
    if (!$attendu || !is_string($cle) || !hash_equals((string) $attendu, hash('sha256', $cle))) throw new Refus('Accès refusé.', 403);
    if (!empty($entree['test'])) return ['ok' => true];
    $slug = nfc(champ('slug', 200));
    if (!preg_match('~^[\p{Ll}\p{N}]+(-[\p{Ll}\p{N}]+)*$~uD', $slug) || mb_strlen($slug) > 90) throw new Refus('Nom de guide invalide.');
    $rubrique = champ('rubrique', 40);
    if (!in_array($rubrique, ['société', 'économie', 'international', 'histoire', 'institutions'], true)) throw new Refus('Rubrique invalide.');
    $a = [];
    foreach (['titre' => 200, 'chapo' => 1500, 'corps' => 60000, 'sources' => 20000, 'image_alt' => 400, 'fiche_relecture' => 12000] as $k => $max) {
        $a[$k] = trim(champ($k, $max));
        if ($a[$k] === '') throw new Refus("Guide incomplet : $k.");
    }
    foreach (['titre', 'chapo', 'image_alt'] as $k) $a[$k] = htmlspecialchars($a[$k], ENT_NOQUOTES, 'UTF-8');
    $tags = $entree['tags'] ?? [];
    if (!is_array($tags) || count($tags) > 8) throw new Refus('Mots-clés invalides.');
    foreach ($tags as $t) if (!is_string($t) || mb_strlen($t) > 60) throw new Refus('Mots-clés invalides.');
    $chemin = "_contenu/articles/$slug.json";
    if (lireFichierMain($chemin) !== null) throw new Refus('Un article porte déjà ce nom.', 409);
    $video = $entree['video'] ?? null;
    if ($video !== null) {
        if (!is_array($video) || !preg_match('~^[A-Za-z0-9_-]{11}$~D', (string) ($video['id'] ?? '')) || !is_string($video['titre'] ?? null) || mb_strlen($video['titre']) > 150) throw new Refus('Vidéo invalide.');
        $a['video'] = ['id' => $video['id'], 'titre' => htmlspecialchars($video['titre'], ENT_NOQUOTES, 'UTF-8')];
    }
    limiter('robot-depot', 'guide', 3, 86400);
    $date = gmdate('Y-m-d\TH:i:s\Z');
    // signé « La rédaction d'Agora » ; sans image : un humain doit l'ajouter, donc relire, avant l'envoi en relecture
    $equipe = json_decode((string) lireFichierMain(EQUIPE), true) ?: [];
    $article = $a + ['extrait_liste' => $a['chapo'], 'rubrique' => $rubrique, 'tags' => array_values($tags), 'auteurs' => isset($equipe['la-redaction']) ? ['la-redaction'] : [], 'a_la_une' => false, 'image' => '',
        'image_legende' => '© ', 'figure_auto' => true, 'accueil' => true, 'publie' => true, 'publication' => $date, 'modification' => $date, 'soumis_par' => 'robot'];
    $branche = 'redaction/robot-' . alea(6);
    $titre = html_entity_decode($a['titre'], ENT_NOQUOTES, 'UTF-8');
    $entree = ['branche' => $branche, 'message' => 'Guide proposé par le robot : ' . $a['titre'],
        'fichiers' => [['chemin' => $chemin, 'contenu' => json_encode($article, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n"]]];
    enregistrer(['id' => 'robot', 'nom' => 'Robot rédacteur', 'role' => 'redacteur', 'auteur' => null]);
    gh('POST', repo('/pulls'), ['title' => "Article : $titre", 'head' => $branche, 'base' => 'main', 'body' => 'Guide proposé par le robot rédacteur, à relire.']);
    foreach (sql("SELECT email FROM comptes WHERE role = 'admin' AND mdp IS NOT NULL")->fetchAll() as $x) {
        try {
            envoyerMail($x['email'], 'Un guide à relire : ' . html_entity_decode($a['titre'], ENT_NOQUOTES, 'UTF-8'), ['titre' => 'Un nouveau guide à relire',
                'texte' => ['Bonjour,', 'Le robot rédacteur propose un guide : « ' . html_entity_decode($a['titre'], ENT_NOQUOTES, 'UTF-8') . ' ».', 'Relis-le, vérifie les faits, puis ajoute une image.'],
                'bouton' => ['Relire le guide', 'https://agora-media.fr/redaction/#/relecture'], 'note' => ['Rien n’est publié sans ta validation.']]);
        } catch (Throwable) { /* le brouillon est enregistré, l'e-mail n'est qu'une information */ }
    }
    return ['ok' => true];
}

/* ------------------------------------------------------------ actions */
function nomPropre(string $n): string {
    $n = trim(preg_replace('/\s+/u', ' ', $n));
    if (mb_strlen($n) < 2 || mb_strlen($n) > 80 || preg_match('/[<>"\x00-\x1f]/', $n)) throw new Refus('Nom invalide.');
    return $n;
}
$actions = [
    'connexion' => function () {
        $email = mb_strtolower(trim(champ('email', 200)));
        $mdp = champ('mdp', 400);
        limiter('connexion-ip', ip(), 30, 900);
        $c = sql('SELECT * FROM comptes WHERE email = ?', [$email])->fetch() ?: null;
        // la limite par compte ne s'applique pas sur un appareil déjà reconnu : un inconnu qui
        // multiplie les essais ne peut pas empêcher le vrai titulaire de se connecter
        if (!$c || !appareilConnu($c)) limiter('connexion-compte', $email, 10, 900);
        if (!verifierMdp($c['mdp'] ?? null, $mdp)) throw new Refus('Adresse e-mail ou mot de passe incorrect.', 403);
        if (appareilConnu($c)) return ouvrirSession($c, false);
        return ['defi' => creerDefi('connexion', $c, $c['email']), 'vers' => masquer($c['email'])];
    },
    'code' => function () {
        global $entree;
        $d = verifierDefi(['connexion']);
        $c = sql('SELECT * FROM comptes WHERE id = ?', [$d['compte']])->fetch() ?: throw new Refus('Code incorrect ou expiré.', 403);
        return ouvrirSession($c, ($entree['retenir'] ?? false) === true);
    },
    // choisir son mot de passe : uniquement avec le lien personnel envoyé par un administrateur
    'lien' => function () { limiter('lien-voir', ip(), 60, 900); compteDuLien(); return ['ok' => true]; },   // encore valable ? n'envoie rien
    'oubli' => function () {
        limiter('oubli-ip', ip(), 10, 3600);
        $c = compteDuLien();
        limiter('oubli', $c['id'], 4, 3600);
        return ['defi' => creerDefi('oubli', $c, $c['email']), 'vers' => masquer($c['email']), 'email' => $c['email']];
    },
    'nouveau-mdp' => function () {
        $m = champ('mdp', 400);
        limiter('lien', ip(), 40, 900);
        $d0 = sql('SELECT c.* FROM defis d JOIN comptes c ON c.id = d.compte WHERE d.id = ?', [champ('defi', 64)])->fetch();
        controlerMdp($m, $d0['email'] ?? 'x@x', $d0['nom'] ?? 'x');
        $invite = compteDuLien();
        $d = verifierDefi(['oubli']);
        if ($d['compte'] !== $invite['id']) throw new Refus('Code incorrect ou expiré.', 403);
        sql('UPDATE comptes SET mdp = ? WHERE id = ?', [hacher($m), $d['compte']]);
        sql('DELETE FROM liens WHERE compte = ?', [$d['compte']]);   // le lien ne sert qu'une fois
        toutDeconnecter($d['compte']);
        $c = sql('SELECT * FROM comptes WHERE id = ?', [$d['compte']])->fetch();
        journal($c, 'mot de passe choisi');
        prevenir($c['email'], 'Ton mot de passe Agora a été changé', 'Ton mot de passe de l’espace rédaction vient d’être changé.', 'Mot de passe changé');
        global $entree;
        return ouvrirSession($c, ($entree['retenir'] ?? false) === true);
    },
    'moi' => function () { secours(); $c = compteConnecte(); return ['compte' => $c ? fiche($c) : null]; },
    'deconnexion' => function () {
        $j = $_COOKIE[cookieNom('s')] ?? '';
        if (is_string($j)) sql('DELETE FROM sessions WHERE h = ?', [hash('sha256', $j)]);
        poserCookie('s', '', 0);
        return ['ok' => true];
    },
    'deconnexion-partout' => function () { $c = exiger(); toutDeconnecter($c['id']); poserCookie('s', '', 0); poserCookie('a', '', 0); journal($c, 'déconnexion partout'); return ['ok' => true]; },
    'changer-mdp' => function () {
        $c = exiger();
        limiter('mdp', $c['id'], 8, 900);
        if (!verifierMdp($c['mdp'], champ('actuel', 400))) throw new Refus('Ton mot de passe actuel est incorrect.', 403);
        $m = champ('mdp', 400);
        controlerMdp($m, $c['email'], $c['nom']);
        sql('UPDATE comptes SET mdp = ? WHERE id = ?', [hacher($m), $c['id']]);
        toutDeconnecter($c['id']);
        journal($c, 'mot de passe changé');
        prevenir($c['email'], 'Ton mot de passe Agora a été changé', 'Ton mot de passe de l’espace rédaction vient d’être changé. Tes autres appareils ont été déconnectés.', 'Mot de passe changé');
        return ouvrirSession($c, true);
    },
    'changer-email' => function () {
        $c = exiger();
        limiter('mdp', $c['id'], 8, 900);
        if (!verifierMdp($c['mdp'], champ('actuel', 400))) throw new Refus('Ton mot de passe est incorrect.', 403);
        $e = courriel(champ('email', 200));
        if (sql('SELECT 1 FROM comptes WHERE email = ?', [$e])->fetch()) throw new Refus('Cette adresse est déjà utilisée.', 409);
        return ['defi' => creerDefi('email', $c, $e), 'vers' => masquer($e)];
    },
    'confirmer-email' => function () {
        $c = exiger();
        $d = verifierDefi(['email']);
        if ($d['compte'] !== $c['id']) throw new Refus('Code incorrect ou expiré.', 403);
        try { sql('UPDATE comptes SET email = ? WHERE id = ?', [$d['email'], $c['id']]); } catch (PDOException) { throw new Refus('Cette adresse est déjà utilisée.', 409); }
        journal($c, 'adresse changée');
        prevenir($c['email'], 'Ton adresse Agora a été changée', 'L’adresse de connexion de ton compte Agora vient d’être remplacée par ' . masquer($d['email']) . '.', 'Adresse e-mail changée');
        return ['compte' => fiche(['email' => $d['email']] + $c)];
    },

    'equipe' => function () {
        exiger('admin');
        return ['comptes' => sql('SELECT id, nom, email, role, auteur, vu, mdp IS NOT NULL AS actif FROM comptes ORDER BY nom')->fetchAll(),
            'journal' => sql('SELECT quand, nom, action, detail FROM journal ORDER BY quand DESC LIMIT 60')->fetchAll()];
    },
    'equipe-ajouter' => function () {
        $c = exiger('admin');
        limiter('invitation', $c['id'], 20, 3600);
        $nom = nomPropre(champ('nom', 200));
        $e = courriel(champ('email', 200));
        $role = champ('role', 20);
        $auteur = champ('auteur', 90) ?: null;
        if (!in_array($role, ROLES, true) || ($auteur !== null && !preg_match('~^[a-z0-9-]{1,80}$~D', $auteur))) throw new Refus('Requête invalide.');
        if (sql('SELECT 1 FROM comptes WHERE email = ?', [$e])->fetch()) throw new Refus('Un accès existe déjà pour cette adresse.', 409);
        $id = alea(12);
        envoyerMail($e, 'Bienvenue dans la rédaction d’Agora', ['titre' => 'Bienvenue dans la rédaction !',
            'texte' => ["Bonjour $nom,", "{$c['nom']} t’a créé un accès à l’espace rédaction d’Agora. Pour l’activer, clique sur le bouton : tu recevras un code pour choisir ton mot de passe."],
            'bouton' => ['Choisir mon mot de passe', lienMdp($id)], 'apres' => ['Ce lien est personnel, valable 7 jours et ne fonctionne qu’une fois.']]);
        sql('INSERT INTO comptes (id, email, nom, role, auteur, cree) VALUES (?, ?, ?, ?, ?, ?)', [$id, $e, $nom, $role, $auteur, time()]);
        journal($c, 'accès créé', "$nom ($role)");
        return ['ok' => true];
    },
    'equipe-role' => function () {
        $c = exiger('admin');
        $id = champ('id', 40); $role = champ('role', 20);
        if (!in_array($role, ROLES, true)) throw new Refus('Requête invalide.');
        if ($id === $c['id']) throw new Refus('Tu ne peux pas changer ton propre rôle.');
        $x = sql('SELECT * FROM comptes WHERE id = ?', [$id])->fetch() ?: throw new Refus('Compte introuvable.', 404);
        sql('UPDATE comptes SET role = ? WHERE id = ?', [$role, $id]);
        journal($c, 'rôle changé', $x['nom'] . ' : ' . $role);
        return ['ok' => true];
    },
    'equipe-lien' => function () {
        $c = exiger('admin');
        limiter('invitation', $c['id'], 20, 3600);
        $x = sql('SELECT * FROM comptes WHERE id = ?', [champ('id', 40)])->fetch() ?: throw new Refus('Compte introuvable.', 404);
        envoyerLien($x, $c['nom']);
        journal($c, 'lien de mot de passe envoyé', $x['nom']);
        return ['ok' => true];
    },
    'equipe-supprimer' => function () {
        $c = exiger('admin');
        $id = champ('id', 40);
        if ($id === $c['id']) throw new Refus('Tu ne peux pas supprimer ton propre accès.');
        $x = sql('SELECT * FROM comptes WHERE id = ?', [$id])->fetch() ?: throw new Refus('Compte introuvable.', 404);
        toutDeconnecter($id);
        liens(); sql('DELETE FROM liens WHERE compte = ?', [$id]);
        sql('DELETE FROM comptes WHERE id = ?', [$id]);
        journal($c, 'accès supprimé', $x['nom']);
        return ['ok' => true];
    },

    'robot' => fn () => deposerGuide(),
    'vues' => function () {
        exiger();
        sql('CREATE TABLE IF NOT EXISTS vues (slug TEXT NOT NULL, jour TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (slug, jour))');
        $l = [];
        // vues relevées sur l'ancien site Wix (depuis le 1er novembre 2023), ajoutées au compteur
        $ancien = json_decode((string) @file_get_contents(__DIR__ . '/vues-ancien-site.json'), true) ?: [];
        foreach ($ancien as $s => $n) $l[nfc($s)] = ['total' => (int) $n, 'depuis' => '2023-11-01', 'ancien' => (int) $n];
        foreach (sql('SELECT slug, SUM(n) AS total, MIN(jour) AS depuis FROM vues GROUP BY slug')->fetchAll() as $x) {
            $a = $l[$x['slug']]['ancien'] ?? 0;
            $l[$x['slug']] = ['total' => $a + (int) $x['total'], 'depuis' => $a ? '2023-11-01' : $x['depuis'], 'ancien' => $a];
        }
        return ['vues' => $l];
    },
    'robot-etat' => function () { exiger('admin'); reglages(); return ['actif' => (bool) sql("SELECT 1 FROM reglages WHERE cle = 'robot'")->fetch()]; },
    'robot-cle' => function () {
        $c = exiger('admin');
        reglages();
        $cle = 'agora-robot-' . alea(24);
        sql("INSERT OR REPLACE INTO reglages VALUES ('robot', ?)", [hash('sha256', $cle)]);
        journal($c, 'clé du robot créée');
        return ['cle' => $cle];   // affichée une seule fois : seule son empreinte est gardée
    },
    'robot-couper' => function () { $c = exiger('admin'); reglages(); sql("DELETE FROM reglages WHERE cle = 'robot'"); journal($c, 'robot coupé'); return ['ok' => true]; },

    // lecture du dépôt (public), avec une liste fermée d'adresses
    'lire' => function () {
        global $entree;
        exiger();
        $p = champ('chemin', 1200);
        $ok = preg_match('~^/(contents/[^?#]+\?ref=[^&#]+|git/(ref|matching-refs)/heads/[^?#]+|pulls\?state=open&per_page=100|pulls/\d+/reviews|compare/main\.\.\.[^?#]+|commits/[0-9a-f]{40}/check-runs)(&_=\d+)?$~D', $p);
        if (!$ok || preg_match('~\.\.|%2e|%5c|[\x00-\x20\x5c]~i', preg_replace('~^/compare/main\.\.\.~', '', $p))) throw new Refus('Lecture refusée.', 403);
        $brut = ($entree['brut'] ?? false) === true;
        try { return ['donnees' => gh('GET', repo($p), null, 'robot', $brut)]; }
        catch (ErreurGitHub $e) { throw new Refus($e->statut === 404 ? 'Élément introuvable sur GitHub.' : 'GitHub a refusé la lecture.', $e->statut === 404 ? 404 : 502); }
    },
    'articles' => function () {
        exiger();
        [$o, $n] = explode('/', DEPOT);
        $q = 'query($o:String!,$n:String!){repository(owner:$o,name:$n){object(expression:"main:_contenu/articles"){... on Tree{entries{name object{... on Blob{text}}}}}}}';
        $r = gh('POST', '/graphql', ['query' => $q, 'variables' => ['o' => $o, 'n' => $n]]);
        $l = [];
        foreach ($r['data']['repository']['object']['entries'] ?? throw new Refus('GitHub ne répond pas. Réessaie.', 502) as $x) {
            $a = json_decode((string) ($x['object']['text'] ?? ''), true);
            if (!is_array($a) || !str_ends_with($x['name'], '.json')) continue;
            $l[] = ['slug' => nfc(substr($x['name'], 0, -5))] + $a;
        }
        $chemins = [];
        foreach (gh('GET', repo('/git/trees/main?recursive=1'))['tree'] as $x) if (preg_match('~^(assets/img/(articles|partage)|article)/~', $x['path'])) $chemins[] = nfc($x['path']);
        return ['articles' => $l, 'chemins' => $chemins];
    },
    'enregistrer' => fn () => enregistrer(exiger()),
    'proposer' => function () {
        $c = exiger();
        $b = branche();
        droitBranche($c, $b);
        $titre = mb_substr(trim(preg_replace('/[\x00-\x1f]/', ' ', champ('titre', 400))), 0, 200) ?: 'Proposition';
        $p = gh('POST', repo('/pulls'), ['title' => $titre, 'head' => $b, 'base' => 'main', 'body' => 'Proposé par **' . $c['nom'] . '** via l’espace rédaction.']);
        journal($c, 'envoi en relecture', $titre);
        prevenirRelecture($c, $b, (int) $p['number']);
        return ['proposition' => ['number' => $p['number'], 'title' => $p['title'], 'head' => ['ref' => $b, 'sha' => $p['head']['sha'] ?? null]]];
    },
    'renvoyer' => fn () => renvoyer(exiger()),
    'abandonner' => function () {
        $c = exiger();
        $b = branche();
        droitBranche($c, $b);
        [$o] = explode('/', DEPOT);
        foreach (gh('GET', repo('/pulls?state=open&head=' . rawurlencode("$o:$b"))) as $p) if (($p['head']['ref'] ?? '') === $b) { retirerDeLaFile($p['number']); gh('PATCH', repo('/pulls/' . $p['number']), ['state' => 'closed']); }
        try { gh('DELETE', repo('/git/refs/heads/' . segments($b))); } catch (ErreurGitHub $e) { if (!in_array($e->statut, [404, 422], true)) throw $e; }
        sql('DELETE FROM branches WHERE nom = ?', [$b]);
        journal($c, 'brouillon supprimé', $b);
        return ['ok' => true];
    },
    'corrections' => function () {
        $c = exiger('chef');
        $n = numero();
        $p = proposition($n);
        reserveAdmin($c, $p['head']['ref']);
        $r = trim(champ('remarque', 4000)) ?: throw new Refus('Écris la remarque pour le rédacteur.');
        gh('POST', repo("/pulls/$n/reviews"), ['event' => 'REQUEST_CHANGES', 'body' => $r], 'validation');
        retirerDeLaFile($n);
        journal($c, 'corrections demandées', "#$n");
        prevenirCorrections($c, $p, $r);
        return ['ok' => true];
    },
    'publier' => function () { global $entree; return publier(exiger('chef'), numero(), champ('sha', 64), ($entree['suite'] ?? false) === true); },
    'publications' => function () { exiger(); return ['numeros' => avancerFile()]; },
    // appelée par GitHub, sans connexion : ne fait que terminer ce qu'un rédacteur en chef a déjà demandé
    'suite' => function () { limiter('suite', ip(), 120, 3600); $n = count(avancerFile()); return ['reste' => $n + envoyerAnnonces() + envoyerStories()]; },
];

if (!isset($actions[$action])) throw new Refus('Action inconnue.', 404);
try { repondre($actions[$action]()); }
catch (ErreurGitHub $e) {
    error_log("agora github {$e->statut}: " . $e->getMessage());
    if ($e->statut === 401) throw new Refus('La clé GitHub a expiré : préviens un administrateur.', 502);
    if (in_array($e->statut, [409, 422], true)) throw new Refus('GitHub a refusé : quelqu’un a peut-être modifié la même chose. Recharge et réessaie.', 409);
    throw new Refus('GitHub a refusé la demande (' . $e->statut . ').', 502);
}
