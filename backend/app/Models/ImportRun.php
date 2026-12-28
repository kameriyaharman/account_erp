<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Support\CurrentCompany;
use App\Support\Uqc;
use Illuminate\Support\Carbon;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

/**
 * One data import (a Tally or BUSY file). Rows it makes carry its id (see CameFromImport); accounts it changes keep
 * their old values in `before`. A wrong import can be undone once (DataTrash::undoImport).
 */
class ImportRun extends Model
{
    use BelongsToCompany;

    /** Tables whose rows carry import_run_id. */
    public const TAGGED = ['vouchers', 'ledgers', 'items', 'item_groups', 'units', 'account_groups'];

    /** Fields of an existing account that an import may change. */
    public const LEDGER_FIELDS = ['group_id', 'type', 'tax_head', 'opening_balance', 'gstin', 'state_code', 'pan', 'address', 'pincode', 'phone', 'email', 'credit_days', 'code'];

    /** The run that rows being created now belong to. */
    public static ?int $active = null;

    /** Old values noted during the current call: "table:id" => values (the first one noted wins). */
    private static array $noted = [];

    protected $guarded = ['id'];

    protected function casts(): array
    {
        return ['legacy' => 'boolean', 'counts' => 'array', 'finished_at' => 'datetime', 'undone_at' => 'datetime', 'books_begin_before' => 'date'];
    }

    public static function start(string $source, ?string $fileName, ?string $uploadId = null): self
    {
        $company = app(CurrentCompany::class)->require();

        return self::create([
            'user_id' => auth()->id(), 'source' => $source, 'file_name' => $fileName ? mb_substr($fileName, 0, 200) : null,
            'upload_id' => $uploadId, 'books_begin_before' => $company->books_begin,
        ]);
    }

    /** Runs $work with this run active: what it creates is tagged, what it changes is noted. */
    public function track(callable $work): mixed
    {
        self::$active = $this->id;
        self::$noted = [];
        try {
            return $work();
        } finally {
            self::$active = null;
            if (self::$noted) {
                $this->refresh();
                $before = json_decode((string) $this->before, true) ?: [];
                $this->update(['before' => json_encode($before + self::$noted)]);
            }
            self::$noted = [];
        }
    }

    /** Called before an import changes an existing row. Rows this same run made need nothing. */
    public static function noteChange(Model $row, array $fields): void
    {
        if (self::$active === null || $row->getAttribute('import_run_id') === self::$active) {
            return;
        }
        $key = $row->getTable().':'.$row->getKey();
        self::$noted[$key] ??= array_intersect_key($row->getRawOriginal(), array_flip($fields));
    }

    /** A pause longer than this between Tally entries starts another old import. */
    private const OLD_GAP_MINUTES = 30;

    /**
     * Imports made before runs existed: their entries are still known (meta source "tally"), and they were saved in
     * one burst. Each burst becomes an old run; accounts, items, groups and units made in that burst (from 30 minutes
     * before its first entry to 5 minutes after the last one, never the built-in ones) are counted as the import's.
     * The old values of accounts the import changed were never saved, so those cannot be put back.
     */
    public static function findOld(Company $company): int
    {
        $rows = DB::table('vouchers')->where('company_id', $company->id)->whereNull('import_run_id')->where('meta->source', 'tally')
            ->orderBy('created_at')->get(['id', 'created_at']);
        if ($rows->isEmpty()) {
            return 0;
        }
        $bursts = [];
        $last = null;
        foreach ($rows as $r) {
            $at = Carbon::parse($r->created_at);
            if (! $last || $at->diffInMinutes($last, true) > self::OLD_GAP_MINUTES) {
                $bursts[] = ['from' => $at, 'to' => $at, 'ids' => []];
            }
            $bursts[count($bursts) - 1]['to'] = $at;
            $bursts[count($bursts) - 1]['ids'][] = $r->id;
            $last = $at;
        }
        $setupEnd = Carbon::parse($company->created_at)->addMinutes(2); // the chart of accounts made with the company

        return DB::transaction(function () use ($company, $bursts, $setupEnd) {
            foreach ($bursts as $b) {
                $run = new self(['source' => 'tally', 'legacy' => true, 'user_id' => null]);
                $run->company_id = $company->id;
                $run->created_at = $b['from'];
                $run->finished_at = $b['to'];
                $run->save();
                foreach (array_chunk($b['ids'], 500) as $chunk) {
                    DB::table('vouchers')->whereIn('id', $chunk)->update(['import_run_id' => $run->id]);
                }
                $from = $b['from']->copy()->subMinutes(30)->max($setupEnd);
                $to = $b['to']->copy()->addMinutes(5);
                foreach (['ledgers', 'account_groups', 'items', 'units'] as $t) {
                    $q = DB::table($t)->where('company_id', $company->id)->whereNull('import_run_id')->whereBetween('created_at', [$from, $to]);
                    if (in_array($t, ['ledgers', 'account_groups'], true)) {
                        $q->whereNull('system_code');
                    }
                    if ($t === 'units') {
                        $q->whereNotIn('name', array_keys(Uqc::CODES));
                    }
                    $q->update(['import_run_id' => $run->id]);
                }
                $run->update(['counts' => $run->liveCounts()]);
            }

            return count($bursts);
        });
    }

    /** What undo would take away: entries per type, their dates, and the names of the masters it made. */
    public function preview(): array
    {
        $v = DB::table('vouchers')->where('company_id', $this->company_id)->where('import_run_id', $this->id);
        $names = fn (string $t) => DB::table($t)->where('company_id', $this->company_id)->where('import_run_id', $this->id)->orderBy('name')->limit(60)->pluck('name')->all();

        return [
            'by_type' => (clone $v)->selectRaw('type, count(*) as n')->groupBy('type')->pluck('n', 'type')->map(fn ($n) => (int) $n)->all(),
            'first_date' => (clone $v)->min('date'), 'last_date' => (clone $v)->max('date'),
            'ledgers' => $names('ledgers'), 'items' => $names('items'), 'groups' => [...$names('account_groups'), ...$names('item_groups')],
            'other_entries' => DB::table('vouchers')->where('company_id', $this->company_id)->count() - (clone $v)->count(),
        ];
    }

    /** Rows this run made that are still there, per table. */
    public function liveCounts(): array
    {
        $out = [];
        foreach (self::TAGGED as $t) {
            $out[$t] = DB::table($t)->where('company_id', $this->company_id)->where('import_run_id', $this->id)->count();
        }

        return $out;
    }

    /** Ends the run. One that brought nothing in (e.g. the same file again) is not kept. */
    public function finish(): void
    {
        $counts = $this->liveCounts();
        // keep only old values that really changed (the same file again writes the same opening balances)
        $before = array_filter(json_decode((string) $this->before, true) ?: [], function ($old, $key) {
            [$table, $id] = explode(':', $key, 2);
            $now = (array) DB::table($table)->where('id', $id)->first(array_keys($old));

            return $now && collect($old)->contains(fn ($v, $f) => is_numeric($v) && is_numeric($now[$f] ?? null) ? (float) $v !== (float) $now[$f] : $v !== ($now[$f] ?? null));
        }, ARRAY_FILTER_USE_BOTH);
        $this->before = $before ? json_encode($before) : null;
        if (! array_sum($counts) && ! $before) {
            $this->delete();

            return;
        }
        $this->fill(['counts' => $counts, 'finished_at' => now()])->save();
    }
}
