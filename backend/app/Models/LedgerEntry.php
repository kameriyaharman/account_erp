<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\StoresPlainDates;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class LedgerEntry extends Model
{
    use StoresPlainDates;

    protected array $plainDates = ['date', 'bank_date'];

    use BelongsToCompany;

    public $timestamps = false;

    protected $fillable = ['company_id', 'voucher_id', 'ledger_id', 'date', 'debit', 'credit', 'narration', 'bank_date'];

    protected function casts(): array
    {
        return ['date' => 'date:Y-m-d', 'bank_date' => 'date:Y-m-d', 'debit' => 'decimal:2', 'credit' => 'decimal:2'];
    }

    public function ledger(): BelongsTo
    {
        return $this->belongsTo(Ledger::class);
    }

    public function voucher(): BelongsTo
    {
        return $this->belongsTo(Voucher::class);
    }
}
