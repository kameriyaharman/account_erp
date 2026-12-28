<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\CameFromImport;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Item extends Model
{
    use BelongsToCompany, CameFromImport;

    protected $fillable = [
        'company_id', 'name', 'sku', 'type', 'hsn_sac', 'unit_id', 'gst_rate', 'cess_rate', 'tax_category',
        'alt_unit', 'alt_factor', 'sale_price', 'purchase_price', 'price_includes_tax', 'opening_qty', 'opening_value', 'reorder_level',
        'barcode', 'track_stock', 'is_active', 'batch_fields', 'custom_fields', 'item_kind', 'makes_item_id', 'makes_qty', 'item_group_id',
    ];

    protected function casts(): array
    {
        return [
            'batch_fields' => 'array',
            'custom_fields' => 'array',
            'makes_qty' => 'decimal:4',
            'gst_rate' => 'decimal:2',
            'cess_rate' => 'decimal:2',
            'sale_price' => 'decimal:2',
            'purchase_price' => 'decimal:2',
            'opening_qty' => 'decimal:3',
            'opening_value' => 'decimal:2',
            'reorder_level' => 'decimal:3',
            'price_includes_tax' => 'boolean',
            'track_stock' => 'boolean',
            'is_active' => 'boolean',
        ];
    }

    public function unit(): BelongsTo
    {
        return $this->belongsTo(Unit::class);
    }

    public function group(): BelongsTo
    {
        return $this->belongsTo(ItemGroup::class, 'item_group_id');
    }

    public function movements(): HasMany
    {
        return $this->hasMany(StockMovement::class);
    }
}
