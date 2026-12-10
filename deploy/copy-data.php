<?php

/**
 * One-time copy of all ClearTally data from another ClearTally site (Railway) into this server, over HTTPS.
 * Run in cPanel → Terminal:  php copy-data.php https://old-site
 * Asks for the master admin login of the old site. The password is hidden and is not saved.
 * The old site is only read. If anything fails, this server's data stays as it was.
 */
$site = rtrim($argv[1] ?? '', '/');
if (! preg_match('#^(https://|http://127\.0\.0\.1:)#', $site)) {
    exit("Usage: php copy-data.php https://old-site\n");
}
$app = getenv('CLEARTALLY_APP') ?: getenv('HOME').'/cleartally-app';
$envFile = "$app/.env";
$env = [];
foreach (file($envFile, FILE_IGNORE_NEW_LINES) as $l) {
    if (preg_match('/^([A-Z_]+)=(.*)$/', $l, $m)) {
        $env[$m[1]] = trim($m[2], '"');
    }
}
$ask = function (string $label, bool $hide = false): string {
    echo $label;
    $tty = $hide && stream_isatty(STDIN);
    $tty && system('stty -echo');
    $v = trim((string) fgets(STDIN));
    $tty && system('stty echo');
    echo $hide ? "\n" : '';

    return $v;
};
$http = function (string $method, string $path, ?string $token, ?array $body = null, $file = null) use ($site) {
    $c = curl_init($site.'/api/v1/'.$path);
    curl_setopt_array($c, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_TIMEOUT => 900, CURLOPT_CONNECTTIMEOUT => 20,
        CURLOPT_HTTPHEADER => array_filter(['Accept: application/json', 'Content-Type: application/json', $token ? "Authorization: Bearer $token" : null])]);
    $body !== null && curl_setopt($c, CURLOPT_POSTFIELDS, json_encode($body));
    $file ? curl_setopt($c, CURLOPT_FILE, $file) : curl_setopt($c, CURLOPT_RETURNTRANSFER, true);
    $out = curl_exec($c);

    return [curl_getinfo($c, CURLINFO_RESPONSE_CODE), $out, curl_error($c)];
};

$dst = new PDO("mysql:host={$env['DB_HOST']};port={$env['DB_PORT']};dbname={$env['DB_DATABASE']};charset=utf8mb4", $env['DB_USERNAME'], $env['DB_PASSWORD'],
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false]);
$have = (int) $dst->query('select count(*) from users')->fetchColumn();
if ($have > 0 && $ask("This server already has $have logins. Copying REPLACES all data here. Type REPLACE to go on: ") !== 'REPLACE') {
    exit("Stopped. Nothing changed.\n");
}

$email = $ask('Master admin email of the old site: ');
[$code, $out, $err] = $http('POST', 'auth/login', null, ['email' => $email, 'password' => $ask('Password (stays hidden): ', true), 'device' => 'data-copy']);
$token = $code === 200 ? (json_decode($out, true)['token'] ?? null) : null;
if (! $token) {
    exit("LOGIN_FAILED ($code) ".($err ?: (json_decode((string) $out, true)['message'] ?? ''))."\n");
}
echo "Logged in. Downloading...\n";
$f = tmpfile(); // private file, removed by itself when the script ends
[$code, , $err] = $http('GET', 'admin/data-export', $token, null, $f);
$http('POST', 'auth/logout', $token);
if ($code !== 200 || $err) {
    exit("DOWNLOAD_FAILED ($code) $err".($code === 403 ? ' This login is not the master admin.' : '')."\n");
}

$read = function () use ($f) {
    rewind($f);
    while (($l = fgets($f)) !== false) {
        yield json_decode($l, true, 512, JSON_THROW_ON_ERROR);
    }
};
$end = null;
try {
    foreach ($read() as $r) {
        $end = $r;
    }
} catch (JsonException) {
    $end = null;
}
if (! ($end['end'] ?? false)) {
    exit("DOWNLOAD_INCOMPLETE. Nothing changed here.\n");
}

$dst->exec("set foreign_key_checks=0, sql_mode='NO_AUTO_VALUE_ON_ZERO,STRICT_TRANS_TABLES', time_zone='+00:00'");
$dst->beginTransaction();
try {
    $keep = ['migrations'];
    foreach (array_diff($dst->query('show tables')->fetchAll(PDO::FETCH_COLUMN), $keep) as $t) {
        $dst->exec("delete from `$t`");
    }
    $ins = null;
    foreach ($read() as $r) {
        if (isset($r['table'])) {
            foreach ([$r['table'], ...$r['columns']] as $n) {
                preg_match('/^\w+$/', $n) || throw new RuntimeException('bad name in download');
            }
            $ins = $dst->prepare("insert into `{$r['table']}` (`".implode('`,`', $r['columns']).'`) values ('.implode(',', array_fill(0, count($r['columns']), '?')).')');
        } elseif (isset($r['row'])) {
            $ins->execute($r['row']);
        }
    }
    foreach ($end['counts'] as $t => $n) {
        $here = (int) $dst->query("select count(*) from `$t`")->fetchColumn();
        printf("%-24s old %-6d here %d\n", $t, $n, $here);
        $here === $n || throw new RuntimeException("$t does not match");
    }
    $sum = $dst->query('select coalesce(sum(debit),0), coalesce(sum(credit),0) from ledger_entries')->fetch(PDO::FETCH_NUM);
    array_map('strval', $sum) === array_map('strval', $end['ledger']) || throw new RuntimeException('ledger totals do not match');
    echo "Ledger totals match: debit $sum[0], credit $sum[1]\n";
    $up = $dst->prepare('update users set is_super_admin=1 where lower(email)=?');
    foreach ($end['admins'] as $a) {
        $up->execute([$a]);
    }
    $dst->commit();
} catch (Throwable $e) {
    $dst->rollBack();
    exit('COPY_FAILED, nothing changed here: '.$e->getMessage()."\n");
}
echo 'COPY_DONE '.array_sum($end['counts'])." rows\n";

if (($end['counts']['eway_accounts'] ?? 0) > 0) {
    echo "\n{$end['counts']['eway_accounts']} saved e-way bill login(s) are locked with the old site's APP_KEY.\n";
    $key = $ask('Paste the old APP_KEY, or just press Enter to enter those logins again later: ', true);
    if (preg_match('#^base64:[A-Za-z0-9+/]{43}=$#', $key)) {
        file_put_contents($envFile, preg_replace_callback('/^APP_KEY=.*$/m', fn () => "APP_KEY=$key", file_get_contents($envFile)));
        passthru(escapeshellarg(PHP_BINARY).' '.escapeshellarg("$app/artisan").' config:cache');
        echo "APP_KEY_DONE\n";
    } else {
        $dst->exec('delete from eway_accounts');
        echo "EWAY_LOGINS_CLEARED. Enter them again in Settings > E-way bill API.\n";
    }
}
echo "ALL_DONE\n";
