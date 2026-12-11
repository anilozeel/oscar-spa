<?php
/* ============================================================================
   Oscar Spa — sunucu arka ucu (Firebase'siz). oscarseasidehotel.com/spa/api.php
   Giriş + veri saklama: /spa/data/*.json (web'e kapalı). Aynı origin.
   Koleksiyonlar: guests, appointments, sales, commissions, packages, therapistmeta
   Kullanıcılar (giriş + rol): data/users.json
   ============================================================================ */
mb_internal_encoding('UTF-8');
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

$SECRET = 'oscarspa-srv-7c1f9a2b6e4d8'; // token imzası (sunucuda kalır)
$DIR    = __DIR__ . '/data';
$COLLS  = array('guests','appointments','sales','commissions','packages','therapistmeta');

/* --- veri klasörü + web erişim kapatma (ilk çalıştırmada) --- */
if (!is_dir($DIR)) { @mkdir($DIR, 0775, true); }
$HT = $DIR . '/.htaccess';
if (!is_file($HT)) { @file_put_contents($HT, "Require all denied\nDeny from all\n"); }

/* --- json yardımcıları (yedekli: .bak) --- */
function jload($f, $d = array()) {
  foreach (array($f, $f.'.bak') as $p) {
    if (is_file($p)) { $r = @file_get_contents($p); if ($r !== false && $r !== '') { $j = json_decode($r, true); if (is_array($j)) return $j; } }
  }
  return $d;
}
function jsave($f, $data) {
  if (is_file($f)) { @copy($f, $f.'.bak'); } // her yazımda yedek
  @file_put_contents($f, json_encode($data, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES), LOCK_EX);
}
function collFile($coll) { global $DIR, $COLLS; if (!in_array($coll, $COLLS, true)) return null; return $DIR.'/'.$coll.'.json'; }
function body() { $b = json_decode(file_get_contents('php://input'), true); return is_array($b) ? $b : array(); }
function out($o) { echo json_encode($o, JSON_UNESCAPED_UNICODE); exit; }
function fail($m, $code = 400) { http_response_code($code); out(array('ok'=>false,'error'=>$m)); }

/* --- kullanıcılar (ilk çalıştırmada tohumla) --- */
$USERS = $DIR . '/users.json';
function seedUsers() {
  $h = function ($p) { return password_hash($p, PASSWORD_DEFAULT); };
  return array(
    'cigdem'     => array('pass'=>$h('cigdem123'), 'name'=>'Çiğdem',     'role'=>'owner',     'therapistId'=>null, 'active'=>true),
    'bilgin'     => array('pass'=>$h('bilgin.123'),'name'=>'Bilgin',     'role'=>'manager',   'therapistId'=>null, 'active'=>true),
    'dita'       => array('pass'=>$h('dita123'),   'name'=>'Dita',       'role'=>'therapist', 'therapistId'=>'t1', 'active'=>true),
    'sitti'      => array('pass'=>$h('sitti123'),  'name'=>'Sitti',      'role'=>'therapist', 'therapistId'=>'t2', 'active'=>true),
    'resepsiyon' => array('pass'=>$h('onburo.123'),'name'=>'Resepsiyon', 'role'=>'reception', 'therapistId'=>null, 'active'=>true),
  );
}
if (!is_file($USERS)) { jsave($USERS, seedUsers()); }

/* --- kurtarılan satışları bir kez tohumla (FTP log.json yedeğinden, 237 satış) --- */
$SALESF = $DIR . '/sales.json';
if (!is_file($SALESF) && is_file(__DIR__.'/_seed_sales.php')) {
  $seed = @include __DIR__.'/_seed_sales.php';
  if (is_array($seed)) { $sm = array(); foreach ($seed as $s) { if (is_array($s) && isset($s['id'])) $sm[$s['id']] = $s; } if ($sm) jsave($SALESF, $sm); }
}

/* --- token --- */
function mkToken($u) { global $SECRET; $sig = substr(hash_hmac('sha256', strtolower($u), $SECRET), 0, 32); return rtrim(strtr(base64_encode(strtolower($u)), '+/', '-_'), '=') . '.' . $sig; }
function authUser() {
  global $USERS, $SECRET;
  $h = isset($_SERVER['HTTP_X_SPA_TOKEN']) ? $_SERVER['HTTP_X_SPA_TOKEN'] : (isset($_GET['t']) ? $_GET['t'] : '');
  if (!$h || strpos($h, '.') === false) return null;
  list($b, $sig) = explode('.', $h, 2);
  $u = base64_decode(strtr($b, '-_', '+/'));
  if ($u === false || $u === '') return null;
  $exp = substr(hash_hmac('sha256', strtolower($u), $SECRET), 0, 32);
  if (!hash_equals($exp, $sig)) return null;
  $users = jload($USERS, array()); $u = strtolower($u);
  if (!isset($users[$u]) || empty($users[$u]['active'])) return null;
  $x = $users[$u]; $x['username'] = $u; return $x;
}
function rosterOut() { // appusers koleksiyonu (şifresiz)
  global $USERS; $users = jload($USERS, array()); $out = array();
  foreach ($users as $un => $x) { $out[] = array('id'=>$un, 'username'=>$un, 'name'=>$x['name'], 'role'=>$x['role'], 'therapistId'=>isset($x['therapistId'])?$x['therapistId']:null, 'active'=>!empty($x['active'])); }
  return $out;
}

$fn = isset($_GET['fn']) ? $_GET['fn'] : '';
$method = $_SERVER['REQUEST_METHOD'];

/* ===== GİRİŞ ===== */
if ($fn === 'login' && $method === 'POST') {
  $b = body(); $u = strtolower(trim((string)(isset($b['u'])?$b['u']:''))); $p = (string)(isset($b['p'])?$b['p']:'');
  if ($u === '' || $p === '') fail('eksik', 400);
  $users = jload($USERS, array());
  if (!isset($users[$u]) || empty($users[$u]['active'])) fail('login', 401);
  if (!password_verify($p, $users[$u]['pass'])) fail('login', 401);
  $x = $users[$u];
  out(array('ok'=>true, 'token'=>mkToken($u), 'user'=>array('username'=>$u,'name'=>$x['name'],'role'=>$x['role'],'therapistId'=>isset($x['therapistId'])?$x['therapistId']:null)));
}

/* ===== bundan sonrası giriş gerektirir ===== */
$me = authUser();
if (!$me) fail('unauthorized', 401);

/* ===== TÜM VERİYİ ÇEK ===== */
if ($fn === 'pull' && $method === 'GET') {
  $data = array();
  foreach ($COLLS as $c) { $m = jload(collFile($c), array()); $data[$c] = array_values($m); }
  $data['appusers'] = rosterOut();
  out(array('ok'=>true, 'data'=>$data, 'me'=>array('username'=>$me['username'],'role'=>$me['role'])));
}

/* ===== DOKÜMAN YAZ (ekle/güncelle = replace) ===== */
if ($fn === 'set' && $method === 'POST') {
  $b = body(); $coll = (string)(isset($b['coll'])?$b['coll']:''); $id = (string)(isset($b['id'])?$b['id']:''); $doc = isset($b['doc'])&&is_array($b['doc']) ? $b['doc'] : null;
  $f = collFile($coll); if (!$f || $id === '' || $doc === null) fail('bad', 400);
  $doc['id'] = $id; $m = jload($f, array()); $m[$id] = $doc; jsave($f, $m); out(array('ok'=>true));
}

/* ===== DOKÜMAN BİRLEŞTİR (merge) ===== */
if ($fn === 'merge' && $method === 'POST') {
  $b = body(); $coll = (string)(isset($b['coll'])?$b['coll']:''); $id = (string)(isset($b['id'])?$b['id']:''); $patch = isset($b['patch'])&&is_array($b['patch']) ? $b['patch'] : null;
  $f = collFile($coll); if (!$f || $id === '' || $patch === null) fail('bad', 400);
  $m = jload($f, array()); $cur = isset($m[$id])&&is_array($m[$id]) ? $m[$id] : array('id'=>$id);
  foreach ($patch as $k => $v) { $cur[$k] = $v; } $cur['id'] = $id; $m[$id] = $cur; jsave($f, $m); out(array('ok'=>true));
}

/* ===== DOKÜMAN SİL ===== */
if ($fn === 'del' && $method === 'POST') {
  $b = body(); $coll = (string)(isset($b['coll'])?$b['coll']:''); $id = (string)(isset($b['id'])?$b['id']:'');
  $f = collFile($coll); if (!$f || $id === '') fail('bad', 400);
  $m = jload($f, array()); if (isset($m[$id])) { unset($m[$id]); jsave($f, $m); } out(array('ok'=>true));
}

/* ===== KENDİ ŞİFRENİ DEĞİŞTİR ===== */
if ($fn === 'setpass' && $method === 'POST') {
  $b = body(); $np = (string)(isset($b['pass'])?$b['pass']:''); if (strlen($np) < 4) fail('kısa', 400);
  $users = jload($USERS, array()); $un = $me['username']; if (!isset($users[$un])) fail('yok', 400);
  $users[$un]['pass'] = password_hash($np, PASSWORD_DEFAULT); jsave($USERS, $users); out(array('ok'=>true));
}

/* ===== KULLANICI EKLE/DÜZENLE (owner/manager) ===== */
if ($fn === 'saveuser' && $method === 'POST') {
  if (!in_array($me['role'], array('owner','manager'), true)) fail('yetki', 403);
  $b = body(); $u = strtolower(trim((string)(isset($b['username'])?$b['username']:''))); if ($u === '') fail('ad', 400);
  $users = jload($USERS, array());
  $x = isset($users[$u]) ? $users[$u] : array('name'=>$u,'role'=>'reception','therapistId'=>null,'active'=>true,'pass'=>password_hash('1234', PASSWORD_DEFAULT));
  if (isset($b['name'])) $x['name'] = (string)$b['name'];
  if (isset($b['role'])) $x['role'] = (string)$b['role'];
  if (array_key_exists('therapistId', $b)) $x['therapistId'] = $b['therapistId'];
  if (isset($b['active'])) $x['active'] = !empty($b['active']);
  if (!empty($b['pass'])) $x['pass'] = password_hash((string)$b['pass'], PASSWORD_DEFAULT);
  $users[$u] = $x; jsave($USERS, $users); out(array('ok'=>true));
}
if ($fn === 'deluser' && $method === 'POST') {
  if ($me['role'] !== 'owner') fail('yetki', 403);
  $b = body(); $u = strtolower(trim((string)(isset($b['username'])?$b['username']:'')));
  $users = jload($USERS, array()); if (isset($users[$u]) && $u !== 'cigdem') { unset($users[$u]); jsave($USERS, $users); } out(array('ok'=>true));
}

fail('unknown_fn', 404);
