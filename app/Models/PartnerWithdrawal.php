<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PartnerWithdrawal extends Model
{
    protected $table = 'partner_withdrawals';

    protected $guarded = ['id'];

    protected function casts(): array
    {
        return ['amount' => 'float', 'bank' => 'array', 'requested_at' => 'datetime', 'decided_at' => 'datetime', 'paid_at' => 'datetime'];
    }

    public function partner(): BelongsTo
    {
        return $this->belongsTo(Partner::class);
    }

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class);
    }
}
