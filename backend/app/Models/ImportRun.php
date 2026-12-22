<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Support\CurrentCompany;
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
    public const TAGGED = ['vouchers', 'ledgers', 'items', 'units', 'account_groups'];

    /** Fields of an existing account that an import may change. */
    public const LEDGER_FIELDS = ['group_id', 'type', 'tax_head', 'opening_balance', 'gstin', 'state_code', 'pan', 'address', 'pincode', 'phone', 'email', 'credit_days', 'code'];

    /** The run that rows being created now belong to. */
    public static ?int $active = null;

    /** Old values noted during the current call: "table:id" => values (the first one noted wins). */
    private static array $noted = [];

    protected $guarded = ['id'];

    protected function casts(): array
    {
        return ['counts' => 'array', 'finished_at' => 'datetime', 'undone_at' => 'datetime', 'books_begin_before' => 'date'];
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
