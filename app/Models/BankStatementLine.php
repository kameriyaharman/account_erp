<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\StoresPlainDates;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class BankStatementLine extends Model
{
    use BelongsToCompany, StoresPlainDates;

    protected array $plainDates = ['date'];

    protected $fillable = [
        'company_id', 'bank_ledger_id', 'batch', 'date', 'description', 'reference', 'withdrawal', 'deposit', 'balance',
        'status', 'suggested_ledger_id', 'suggestion_reason', 'voucher_id', 'hash',
    ];

    protected function casts(): array
    {
        return ['date' => 'date:Y-m-d', 'withdrawal' => 'decimal:2', 'deposit' => 'decimal:2', 'balance' => 'decimal:2'];
    }

    public function suggestedLedger(): BelongsTo
    {
        return $this->belongsTo(Ledger::class, 'suggested_ledger_id');
    }

    public function voucher(): BelongsTo
    {
        return $this->belongsTo(Voucher::class);
    }
}
