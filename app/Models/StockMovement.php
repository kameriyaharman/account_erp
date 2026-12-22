<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\StoresPlainDates;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class StockMovement extends Model
{
    use StoresPlainDates;

    protected array $plainDates = ['date', 'mfg_date', 'exp_date'];

    use BelongsToCompany;

    public $timestamps = false;

    protected $fillable = ['company_id', 'voucher_id', 'item_id', 'date', 'qty_in', 'qty_out', 'rate', 'value', 'batch_no', 'lot_no', 'mfg_date', 'exp_date'];

    protected function casts(): array
    {
        return ['date' => 'date:Y-m-d', 'qty_in' => 'decimal:3', 'qty_out' => 'decimal:3', 'rate' => 'decimal:2', 'value' => 'decimal:2', 'mfg_date' => 'date:Y-m-d', 'exp_date' => 'date:Y-m-d'];
    }

    public function item(): BelongsTo
    {
        return $this->belongsTo(Item::class);
    }
}
