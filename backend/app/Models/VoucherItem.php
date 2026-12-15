<?php

namespace App\Models;

use App\Models\Concerns\StoresPlainDates;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class VoucherItem extends Model
{
    use StoresPlainDates;

    protected array $plainDates = ['mfg_date', 'exp_date'];

    public $timestamps = false;

    protected $fillable = [
        'voucher_id', 'line_kind', 'item_id', 'ledger_id', 'description', 'hsn_sac', 'qty', 'unit', 'unit_factor', 'rate', 'price_includes_tax', 'discount_percent',
        'discount_amount', 'taxable_value', 'tax_category', 'gst_rate', 'cgst', 'sgst', 'igst', 'cess', 'total',
        'sort', 'rcm', 'note', 'batch_no', 'lot_no', 'mfg_date', 'exp_date', 'custom_values',
    ];

    protected function casts(): array
    {
        return [
            'qty' => 'decimal:3', 'rate' => 'decimal:2', 'discount_percent' => 'decimal:2',
            'discount_amount' => 'decimal:2', 'taxable_value' => 'decimal:2', 'gst_rate' => 'decimal:2',
            'cgst' => 'decimal:2', 'sgst' => 'decimal:2', 'igst' => 'decimal:2', 'cess' => 'decimal:2',
            'total' => 'decimal:2', 'rcm' => 'boolean', 'mfg_date' => 'date:Y-m-d', 'exp_date' => 'date:Y-m-d',
            'custom_values' => 'array',
        ];
    }

    public function voucher(): BelongsTo
    {
        return $this->belongsTo(Voucher::class);
    }

    public function item(): BelongsTo
    {
        return $this->belongsTo(Item::class);
    }
}
