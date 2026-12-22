<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Subscription extends Model
{
    protected $table = 'subscriptions';

    protected $guarded = ['id'];

    protected $hidden = ['pay_token'];

    /** amount is before GST; GST and total follow it on every save. total is rounded to the whole rupee. */
    protected static function booted(): void
    {
        static::creating(function (Subscription $s) {
            $s->pay_token ??= \Illuminate\Support\Str::random(32);
        });
        static::saving(function (Subscription $s) {
            if ($s->gst_rate === null) {
                $s->gst_rate = $s->plan_id ? (Plan::find($s->plan_id)?->gst_rate ?? 18) : 18;
            }
            $s->gst_amount = round((float) $s->amount * (float) $s->gst_rate / 100, 2);
            $s->total = Plan::roundTotal((float) $s->amount + $s->gst_amount);
        });
    }

    protected function casts(): array
    {
        return ['amount' => 'float', 'gst_rate' => 'float', 'gst_amount' => 'float', 'total' => 'float', 'starts_on' => 'date:Y-m-d', 'ends_on' => 'date:Y-m-d', 'paid_at' => 'datetime'];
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
