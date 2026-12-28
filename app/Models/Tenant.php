<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Tenant extends Model
{
    protected $fillable = ['name', 'plan', 'status', 'trial_ends_at', 'customer_code', 'partner_id', 'partner_mapped_at', 'subscription_ends_at', 'trial_extended_at', 'trial_extended_by'];

    protected function casts(): array
    {
        return ['trial_ends_at' => 'datetime', 'partner_mapped_at' => 'datetime', 'subscription_ends_at' => 'date:Y-m-d', 'trial_extended_at' => 'datetime'];
    }

    public function users(): HasMany
    {
        return $this->hasMany(User::class);
    }

    public function companies(): HasMany
    {
        return $this->hasMany(Company::class);
    }

    public function partner(): BelongsTo
    {
        return $this->belongsTo(Partner::class);
    }

    public function subscriptions(): HasMany
    {
        return $this->hasMany(Subscription::class);
    }

    /** Customer ID shown to partners and admin, e.g. CT000042. */
    public static function codeFor(int $id): string
    {
        return 'CT'.str_pad((string) $id, 6, '0', STR_PAD_LEFT);
    }

    protected static function booted(): void
    {
        static::created(function (Tenant $t) {
            if (! $t->customer_code) {
                $t->forceFill(['customer_code' => self::codeFor($t->id)])->saveQuietly();
            }
        });
    }
}
