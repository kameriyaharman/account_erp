<?php

/**
 * One-time copy of all ClearTally data from another MySQL server (Railway) into this server's database.
 * Run in cPanel → Terminal:  php copy-data.php HOST PORT DATABASE USER
 * The password is asked on screen, is not shown while typing and is not saved anywhere.
 * The source is only read. Everything happens in one transaction: if anything fails, this server's data stays as it was.
 */
[$self, $host, $port, $db, $user] = $argv + [null, null, null, null, null];
if (! $user) {
    exit("Usage: php copy-data.php HOST PORT DATABASE USER\n");
}
$app = getenv('CLEARTALLY_APP') ?: getenv('HOME').'/cleartally-app';
$envFile = "$app/.env";
$env = [];
foreach (file($envFile, FILE_IGNORE_NEW_LINES) as $line) {
    if (preg_match('/^([A-Z_]+)=(.*)$/', $line, $m)) {
        $env[$m[1]] = trim($m[2], '"');
    }
}
$hidden = function (string $label): string {
    echo $label;
    system('stty -echo');
    $v = trim((string) fgets(STDIN));
    system('stty echo');
    echo "\n";

    return $v;
};
$opt = [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_EMULATE_PREPARES => false, PDO::ATTR_STRINGIFY_FETCHES => true];
$dst = new PDO("mysql:host={$env['DB_HOST']};port={$env['DB_PORT']};dbname={$env['DB_DATABASE']};charset=utf8mb4", $env['DB_USERNAME'], $env['DB_PASSWORD'], $opt);
$have = (int) $dst->query('select count(*) from users')->fetchColumn();
if ($have > 0) {
    echo "This server already has $have logins. Copying REPLACES all data here. Type REPLACE to go on: ";
    if (trim((string) fgets(STDIN)) !== 'REPLACE') {
        exit("Stopped. Nothing changed.\n");
    }
}
$pass = $hidden('Paste the Railway DB_PASSWORD and press Enter (it stays hidden): ');
try {
    // encrypted connection; Railway's MySQL uses its own self-signed certificate
    $src = new PDO("mysql:host=$host;port=$port;dbname=$db;charset=utf8mb4", $user, $pass, $opt + [PDO::MYSQL_ATTR_SSL_CA => '', PDO::MYSQL_ATTR_SSL_CIPHER => 'DEFAULT', PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT => false, PDO::ATTR_TIMEOUT => 20]);
} catch (PDOException $e) {
    exit('Could not connect: '.$e->getMessage()."\n");
}
unset($pass);
if (! ($src->query("show session status like 'Ssl_cipher'")->fetch()['Value'] ?? '')) {
    exit("Connection is not encrypted. Stopped. Nothing changed.\n");
}

$skip = ['migrations', 'cache', 'cache_locks', 'jobs', 'job_batches', 'failed_jobs', 'sessions'];
$tables = fn (PDO $p) => array_values(array_diff($p->query('show tables')->fetchAll(PDO::FETCH_COLUMN), $skip));
$cols = fn (PDO $p, string $t) => array_column(array_filter($p->query("show columns from `$t`")->fetchAll(), fn ($c) => ! str_contains($c['Extra'], 'GENERATED') || str_contains($c['Extra'], 'DEFAULT_GENERATED')), 'Field');
$list = $tables($src);
if ($missing = array_diff($list, $tables($dst))) {
    exit('These tables are not on this server yet, deploy first: '.implode(', ', $missing)."\n");
}
foreach ($list as $t) {
    if ($d = array_diff($cols($src, $t), $cols($dst, $t))) {
        exit("Table $t has columns that are not on this server yet, deploy first: ".implode(', ', $d)."\n");
    }
}

$src->exec('set session transaction isolation level repeatable read');
$src->exec('start transaction with consistent snapshot, read only');
$dst->exec("set foreign_key_checks=0, sql_mode='NO_AUTO_VALUE_ON_ZERO,STRICT_TRANS_TABLES', time_zone='+00:00'");
$src->exec("set time_zone='+00:00'");
$dst->beginTransaction();
try {
    foreach (array_diff($tables($dst), []) as $t) {
        $dst->exec("delete from `$t`");
    }
    $total = 0;
    foreach ($list as $t) {
        $c = $cols($src, $t);
        $names = '`'.implode('`,`', $c).'`';
        $rows = $src->query("select $names from `$t`");
        $ins = $dst->prepare("insert into `$t` ($names) values (".implode(',', array_fill(0, count($c), '?')).')');
        $n = 0;
        while ($r = $rows->fetch(PDO::FETCH_NUM)) {
            $ins->execute($r);
            $n++;
        }
        $a = (int) $src->query("select count(*) from `$t`")->fetchColumn();
        $b = (int) $dst->query("select count(*) from `$t`")->fetchColumn();
        if ($a !== $b) {
            throw new RuntimeException("$t: $a rows there, $b here");
        }
        printf("%-28s %d\n", $t, $n);
        $total += $n;
    }
    $sum = 'select coalesce(sum(debit),0), coalesce(sum(credit),0) from ledger_entries';
    if (in_array('ledger_entries', $list, true) && in_array('debit', $cols($src, 'ledger_entries'), true)) {
        $x = $src->query($sum)->fetch(PDO::FETCH_NUM);
        $y = $dst->query($sum)->fetch(PDO::FETCH_NUM);
        if ($x !== $y) {
            throw new RuntimeException('ledger totals do not match');
        }
        echo "Ledger totals match: debit $y[0], credit $y[1]\n";
    }
    $dst->commit();
} catch (Throwable $e) {
    $dst->rollBack();
    exit('Failed, nothing changed here: '.$e->getMessage()."\n");
}
echo "COPY_DONE $total rows\n";
if (in_array('eway_accounts', $list, true) && (int) $dst->query('select count(*) from eway_accounts')->fetchColumn() > 0) {
    echo "Saved e-way bill logins need the old APP_KEY.\n";
    $key = $hidden('Paste the Railway APP_KEY and press Enter (it stays hidden): ');
    if (! preg_match('#^base64:[A-Za-z0-9+/]{43}=$#', $key)) {
        exit("That is not an APP_KEY. Data is copied, only the key was not changed.\n");
    }
    file_put_contents($envFile, preg_replace_callback('/^APP_KEY=.*$/m', fn () => "APP_KEY=$key", file_get_contents($envFile)));
    passthru(escapeshellarg(PHP_BINARY).' '.escapeshellarg("$app/artisan").' config:cache');
    echo "APP_KEY_DONE\n";
}
