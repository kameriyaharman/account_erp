<?php

namespace App\Models;

use App\Models\Concerns\StoresPlainDates;
use App\Support\IndianStates;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Carbon;

class Company extends Model
{
    use StoresPlainDates;

    protected array $plainDates = ['books_begin'];

    protected $fillable = [
        'tenant_id', 'name', 'legal_name', 'gstin', 'gst_type', 'pan', 'state_code', 'address', 'city',
        'pincode', 'phone', 'email', 'books_begin', 'logo_path', 'settings',
    ];

    protected $appends = ['state_name', 'has_password'];

    /** The password to open this company (hashed) is never sent out; only whether there is one. */
    protected $hidden = ['open_password'];

    public function getHasPasswordAttribute(): bool
    {
        return ! empty($this->attributes['open_password'] ?? null);
    }

    protected function casts(): array
    {
        return ['books_begin' => 'date', 'settings' => 'array'];
    }

    public function getStateNameAttribute(): ?string
    {
        return IndianStates::name($this->state_code);
    }

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class);
    }

    public function users(): BelongsToMany
    {
        return $this->belongsToMany(User::class)->withPivot('role')->withTimestamps();
    }

    public function financialYears(): HasMany
    {
        return $this->hasMany(FinancialYear::class);
    }

    /** Indian financial year (April to March) that contains the date. */
    public static function fyStartFor(Carbon|string $date): Carbon
    {
        $date = Carbon::parse($date);
        $year = $date->month >= 4 ? $date->year : $date->year - 1;

        return Carbon::create($year, 4, 1)->startOfDay();
    }
}
