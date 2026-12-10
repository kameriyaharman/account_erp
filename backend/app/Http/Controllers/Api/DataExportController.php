<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * TEMPORARY: lets deploy/copy-data.php move all data from Railway to the BigRock server.
 * Master admin only, and stops working by itself after the date below. Delete this file once the move is done.
 */
class DataExportController extends Controller
{
    private const UNTIL = '2026-12-12 00:00:00';

    private const SKIP = ['migrations', 'cache', 'cache_locks', 'jobs', 'job_batches', 'failed_jobs', 'sessions', 'personal_access_tokens', 'password_reset_tokens'];

    public function __invoke(Request $request)
    {
        abort_if(now('UTC')->gte(self::UNTIL), 404);
        abort_unless($request->user()?->is_super_admin, 403, 'Only the master admin can open this.');
        Log::warning('Full data export', ['user_id' => $request->user()->id, 'ip' => $request->ip()]);

        return response()->stream(function () {
            set_time_limit(0);
            $line = function (array $v) {
                echo json_encode($v, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)."\n";
            };
            $pdo = DB::connection()->getPdo();
            $pdo->exec("set time_zone='+00:00'");
            $pdo->exec('set session transaction isolation level repeatable read');
            $pdo->exec('start transaction with consistent snapshot, read only');
            $counts = [];
            foreach (array_diff($pdo->query('show tables')->fetchAll(\PDO::FETCH_COLUMN), self::SKIP) as $t) {
                $cols = array_column($pdo->query("show columns from `$t`")->fetchAll(\PDO::FETCH_ASSOC), 'Field');
                $line(['table' => $t, 'columns' => $cols]);
                $rows = $pdo->query('select `'.implode('`,`', $cols)."` from `$t`");
                $counts[$t] = 0;
                while ($r = $rows->fetch(\PDO::FETCH_NUM)) {
                    $line(['row' => $r]);
                    $counts[$t]++;
                }
            }
            $sum = $pdo->query('select coalesce(sum(debit),0), coalesce(sum(credit),0) from ledger_entries')->fetch(\PDO::FETCH_NUM);
            $pdo->exec('commit');
            $line(['end' => true, 'counts' => $counts, 'ledger' => $sum, 'admins' => config('app.super_admins', [])]);
        }, 200, ['Content-Type' => 'application/x-ndjson', 'Cache-Control' => 'no-store']);
    }
}
