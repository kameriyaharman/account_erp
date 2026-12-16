<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Plan extends Model
{
    protected $table = 'plans';

    protected $guarded = ['id'];

    protected $appends = ['gst_amount', 'total', 'price_label'];

    public function getGstAmountAttribute(): float
    {
        return round((float) $this->price * (float) ($this->gst_rate ?? 18) / 100, 2);
    }

    /** Price + GST, rounded to the whole rupee (₹2,948.82 → ₹2,949). */
    public function getTotalAttribute(): float
    {
        return self::roundTotal((float) $this->price + $this->gst_amount);
    }

    /** Totals with GST are always whole rupees, like a Tally bill with round off. */
    public static function roundTotal(float $v): float
    {
        return (float) round($v, 0, PHP_ROUND_HALF_UP);
    }

    /** "₹2,499/- + GST": plan prices are always shown before GST. */
    public function getPriceLabelAttribute(): string
    {
        return '₹'.self::inr((float) $this->price).'/- + GST';
    }

    /** Indian digit grouping: 1,00,000 (paise only when not whole). */
    public static function inr(float $v): string
    {
        $whole = (int) floor(abs($v));
        $paise = round(abs($v) - $whole, 2);
        $s = (string) $whole;
        if (strlen($s) > 3) {
            $s = preg_replace('/\B(?=(\d{2})+(?!\d))/', ',', substr($s, 0, -3)).','.substr($s, -3);
        }

        return ($v < 0 ? '-' : '').$s.($paise > 0 ? substr(number_format($paise, 2), 1) : '');
    }

    protected function casts(): array
    {
        return ['price' => 'float', 'gst_rate' => 'float', 'is_active' => 'boolean', 'einvoice' => 'boolean', 'eway' => 'boolean'];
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
