<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\CameFromImport;
use App\Models\Concerns\StoresPlainDates;
use App\Support\IndianStates;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Ledger extends Model
{
    use BelongsToCompany, CameFromImport, StoresPlainDates;

    protected array $plainDates = ['dep_from'];

    public const TYPES = ['party', 'bank', 'cash', 'tax', 'sales', 'purchase', 'general'];

    protected $fillable = [
        'company_id', 'group_id', 'name', 'code', 'type', 'tax_head', 'tax_side', 'opening_balance', 'gstin',
        'gst_type', 'state_code', 'country', 'currency', 'rcm', 'rcm_rate', 'rcm_igst', 'rcm_sales', 'pan', 'tan', 'tds_section', 'bank_name', 'bank_branch', 'address', 'city', 'pincode', 'ship_to', 'phone', 'email', 'credit_days',
        'credit_limit', 'is_msme', 'bank_account_no', 'bank_ifsc', 'system_code', 'is_active',
        'asset_category', 'dep_method', 'dep_rate', 'dep_from', 'residual_value',
    ];

    protected $appends = ['state_name'];

    protected function casts(): array
    {
        return [
            'opening_balance' => 'decimal:2',
            'credit_limit' => 'decimal:2',
            'is_msme' => 'boolean',
            'rcm' => 'boolean', 'rcm_rate' => 'float', 'rcm_igst' => 'boolean', 'rcm_sales' => 'boolean',
            'ship_to' => 'array',
            'is_active' => 'boolean',
            'dep_rate' => 'decimal:2',
            'residual_value' => 'decimal:2',
        ];
    }

    public function getStateNameAttribute(): ?string
    {
        return IndianStates::name($this->state_code);
    }

    public function group(): BelongsTo
    {
        return $this->belongsTo(AccountGroup::class, 'group_id');
    }

    public function entries(): HasMany
    {
        return $this->hasMany(LedgerEntry::class);
    }
}
